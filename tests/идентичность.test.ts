/**
 * Бэктест и бот — один код. Проверяем это буквально: прогон всей истории сразу и прогон «как бот»
 * (на каждой минуте только последние буферБаров свечей) дают байт-в-байт одинаковый журнал.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import path from "path";
import { конфигСтратегии, сПравкой } from "../ядро/конфиг";
import { бектест, минутаБота } from "../ядро/движок";
import { новоеСостояние, type Запись } from "../ядро/стратегия";
import type { Бар } from "../ядро/ряд";

const ПАПКА = path.join(__dirname, "history-oos");

function история(): Record<string, Бар[]> {
  const out: Record<string, Бар[]> = {};
  for (const ф of fs.readdirSync(ПАПКА).filter((f) => f.endsWith("_1m.json"))) {
    const d = JSON.parse(fs.readFileSync(path.join(ПАПКА, ф), "utf8")) as { time: number; open: number; high: number; low: number; close: number; volume: number }[];
    out[ф.replace("_1m.json", "")] = d.map((x) => ({ t: x.time * 1000, o: x.open, h: x.high, l: x.low, c: x.close, v: x.volume }));
  }
  return out;
}

function какБот(ист: Record<string, Бар[]>, к: ReturnType<typeof конфигСтратегии>): Запись[] {
  const с = новоеСостояние(к);
  const времена = [...new Set(Object.values(ист).flatMap((б) => б.map((x) => x.t)))].sort((а, б) => а - б);
  const журнал: Запись[] = [];
  for (const t of времена) журнал.push(...минутаБота(с, t, ист, к, {}));
  return журнал;
}

for (const [имя, правка] of [
  ["конфиг репозитория", {}],
  // Стоп в процентах — чтобы сделок было много и сравнивались не только сигналы.
  ["много сделок", { выход: { стоп: { режим: "процент", минПроцент: 0.1 } }, риск: { максПозиций: 2 }, фильтры: [] }],
  // Фильтры по признакам (ядро/признаки.ts) — тоже должны давать одно и то же в бэктесте и у бота.
  [
    "фильтры признаков",
    {
      выход: { стоп: { режим: "процент", минПроцент: 0.1 } },
      пробой: { минТелоПроцент: 0.05 },
      фильтры: [
        { признак: "отрывПроц", от: 0.05, до: null },
        { признак: "размах120", от: 0.5, до: null },
        { признак: "давление", от: null, до: 20 },
      ],
    },
  ],
] as const) {
  test(`бэктест = бот: ${имя}`, () => {
    const { конфиг: к, ошибки } = сПравкой(конфигСтратегии(), правка);
    assert.deepEqual(ошибки, []);
    const ист = история();
    const р = бектест(ист, к, {});
    const бот = какБот(ист, к);
    // Боевой конфиг строгий: за сутки старой истории сигналов мало — важно, что они есть и совпадают.
    assert.ok(р.журнал.length >= (имя === "конфиг репозитория" ? 1 : 20), `мало событий для проверки: ${р.журнал.length}`);
    assert.equal(JSON.stringify(бот), JSON.stringify(р.журнал));
  });
}
