/**
 * Моментум: бэктест по всей матрице и путь бота (каждый час — только последние 1440 часов свечей,
 * как отдаёт биржа) дают один и тот же журнал и один и тот же капитал.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { конфигСтратегии, сПравкой, хешКонфига } from "../ядро/конфиг";
import { капитал, матрицаИзСвечей, новоеСостояниеМоментума, прогнатьМоментум, ЧАС, type Матрица } from "../ядро/моментум";
import { demoЧасы } from "../бот/моментум";

/** Детерминированный генератор (mulberry32). */
function случайный(семя: number) {
  return () => {
    семя |= 0;
    семя = (семя + 0x6d2b79f5) | 0;
    let t = Math.imul(семя ^ (семя >>> 15), 1 | семя);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function синтетика(монет: number, часов: number): Record<string, { t: number; c: number; qv: number }[]> {
  const r = случайный(42);
  const t0 = Date.UTC(2026, 0, 1);
  const out: Record<string, { t: number; c: number; qv: number }[]> = {};
  for (let s = 0; s < монет; s += 1) {
    const листинг = s % 7 === 0 ? Math.floor(r() * часов * 0.5) : 0;
    const тренд = (r() - 0.5) * 0.002;
    let c = 1 + r() * 100;
    const ряд: { t: number; c: number; qv: number }[] = [];
    for (let h = листинг; h < часов; h += 1) {
      c *= 1 + тренд + (r() - 0.5) * 0.03;
      if (r() < 0.003) continue; // пропуск свечи
      ряд.push({ t: t0 + h * ЧАС, c, qv: (1 + s) * 1e5 * (0.5 + r()) });
    }
    out[`C${String(s).padStart(2, "0")}-USDT`] = ряд;
  }
  return out;
}

function срез(свечи: Record<string, { t: number; c: number; qv: number }[]>, T: number): Матрица {
  const out: Record<string, { t: number; c: number; qv: number }[]> = {};
  for (const [с, ряд] of Object.entries(свечи)) {
    const ч = ряд.filter((б) => б.t + ЧАС <= T && б.t >= T - 1440 * ЧАС);
    if (ч.length) out[с] = ч;
  }
  return матрицаИзСвечей(out);
}

test("моментум: бэктест = бот (срез 1440 часов на каждом часу)", () => {
  const { конфиг: к, ошибки } = сПравкой(конфигСтратегии(), {
    моментум: { кандидатов: 20, монет: 12, k: 3, транши: 4, стопПросадкаПроцент: 100 },
  });
  assert.deepEqual(ошибки, []);
  const свечи = синтетика(24, 24 * 120);
  const полная = матрицаИзСвечей(свечи);
  const хеш = хешКонфига(к);
  const от = полная.часы[0] + 62 * 24 * ЧАС;
  const до = полная.часы[полная.часы.length - 1] + ЧАС;
  const бэктест = прогнатьМоментум(полная, к, хеш, от, до);

  const с = новоеСостояниеМоментума(к, хеш);
  с.последний = Math.ceil(от / ЧАС) * ЧАС - ЧАС;
  const журнал = [];
  for (let T = Math.ceil(от / ЧАС) * ЧАС; T <= до; T += ЧАС) журнал.push(...demoЧасы(с, срез(свечи, T), T, к));

  assert.ok(бэктест.журнал.length > 50, `мало ребалансов: ${бэктест.журнал.length}`);
  assert.equal(JSON.stringify(журнал), JSON.stringify(бэктест.журнал));
  assert.equal(капитал(с), капитал(бэктест.состояние));
});
