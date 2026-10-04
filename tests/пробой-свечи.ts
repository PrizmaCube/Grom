/**
 * Бэктест пробоя горизонтальных уровней только по свечам.
 * Плотностей и стакана нет. 5m, 100 USDT, маржа 10%, плечо 5, до 3 позиций.
 */
import fs from "node:fs";
import path from "node:path";

type Бар = { t: number; o: number; h: number; l: number; c: number; v: number };

const ПАПКА = path.join(__dirname, "скан", "данные");
const СТАРТ = 100;
const МАРЖА = 0.1;
const ПЛЕЧО = 5;
const СЛОТОВ = 3;
const КОМИССИЯ = 0.0005;
const ДЕРЖАТЬ = 48;

function в5м(минуты: Бар[]): Бар[] {
  const ряд: Бар[] = [];
  let бакет: Бар | null = null;
  for (const б of минуты) {
    const t = Math.floor(б.t / 300) * 300;
    if (!бакет || бакет.t !== t) {
      if (бакет) ряд.push(бакет);
      бакет = { ...б, t };
    } else {
      бакет.h = Math.max(бакет.h, б.h);
      бакет.l = Math.min(бакет.l, б.l);
      бакет.c = б.c;
      бакет.v += б.v;
    }
  }
  if (бакет) ряд.push(бакет);
  return ряд;
}

function загрузить(файл: string): Бар[] {
  const сырые = JSON.parse(fs.readFileSync(файл, "utf8")) as { time: number; open: number; high: number; low: number; close: number; volume: number }[];
  return сырые
    .map((с) => ({ t: с.time, o: с.open, h: с.high, l: с.low, c: с.close, v: с.volume }))
    .filter((б) => б.o > 0 && б.h >= б.l && б.c > 0);
}

type Уровень = { цена: number; вид: "high" | "low"; касания: number; последнее: number };

type Сигнал = { символ: string; лонг: boolean; цена: number; sl: number; tp: number };

function сигналыНаБаре(бары: Бар[], atr: number[], i: number, уровни: Уровень[]): Сигнал | null {
  const ход = atr[i];
  if (!(ход > 0) || i < 20) return null;
  const j = i - 6;
  if (j >= 5) {
    let хай = true;
    let лой = true;
    for (let k = j - 5; k <= j + 5; k += 1) {
      if (k === j) continue;
      if (бары[k].h >= бары[j].h) хай = false;
      if (бары[k].l <= бары[j].l) лой = false;
    }
    const допуск = atr[j] * 0.4;
    if (хай && допуск > 0) уровни.push({ цена: бары[j].h, вид: "high", касания: 1, последнее: j });
    if (лой && допуск > 0) уровни.push({ цена: бары[j].l, вид: "low", касания: 1, последнее: j });
  }
  const б = бары[i];
  const прошлый = бары[i - 1];
  let выбран: Сигнал | null = null;
  for (let u = уровни.length - 1; u >= 0; u -= 1) {
    const ур = уровни[u];
    if (i - ур.последнее > 80) {
      уровни.splice(u, 1);
      continue;
    }
    const близко = б.h >= ур.цена - ход * 0.15 && б.l <= ур.цена + ход * 0.15;
    const лонг = ур.вид === "high" && б.c > ур.цена && прошлый.c <= ур.цена;
    const шорт = ур.вид === "low" && б.c < ур.цена && прошлый.c >= ур.цена;
    if ((лонг || шорт) && ур.касания >= 2) {
      const отрыв = Math.abs(б.c - ур.цена) / ход;
      if (отрыв <= 0.35 && !выбран) {
        const зазор = Math.max(ход * 0.25, б.c * 0.0008);
        const мин = Math.max(ход * 0.5, б.c * 0.004);
        const sl = лонг ? Math.min(ур.цена - зазор, б.c - мин) : Math.max(ур.цена + зазор, б.c + мин);
        const риск = Math.abs(б.c - sl);
        const tp = лонг ? б.c + риск * 1.5 : б.c - риск * 1.5;
        выбран = { символ: "", лонг, цена: б.c, sl, tp };
      }
      уровни.splice(u, 1);
      continue;
    }
    if (близко && i - ур.последнее >= 3 && !лонг && !шорт) {
      ур.касания += 1;
      ур.последнее = i;
    }
  }
  if (уровни.length > 12) уровни.splice(0, уровни.length - 12);
  return выбран;
}

const файлы = fs
  .readdirSync(ПАПКА)
  .filter((ф) => ф.endsWith("_1m.json") && !ф.startsWith("NC"));

const ряды = файлы
  .map((ф) => {
    const символ = ф.replace(/_1m\.json$/, "");
    const бары = в5м(загрузить(path.join(ПАПКА, ф)));
    const оборот = бары.reduce((с, б) => с + б.c * б.v, 0);
    return { символ, бары, оборот };
  })
  .filter((м) => м.бары.length >= 80 && !/USDTUSDT|USDC|FDUSD|TUSD/.test(м.символ))
  .sort((а, б) => б.оборот - а.оборот)
  .slice(0, 40);

let от = Infinity;
let до = 0;
for (const м of ряды) {
  от = Math.min(от, м.бары[0].t);
  до = Math.max(до, м.бары[м.бары.length - 1].t);
}

type Поз = { символ: string; лонг: boolean; вход: number; sl: number; tp: number; колво: number; t0: number; бар0: number };
const карта = new Map(ряды.map((м) => [м.символ, м.бары]));
const индекс = new Map(ряды.map((м) => [м.символ, new Map(м.бары.map((б, i) => [б.t, i]))]));
const уровни = new Map(ряды.map((м) => [м.символ, [] as Уровень[]]));
const atr = new Map<string, number[]>();
for (const м of ряды) {
  const ряд = new Array<number>(м.бары.length).fill(0);
  let сумма = 0;
  const тр: number[] = [];
  for (let i = 0; i < м.бары.length; i += 1) {
    const б = м.бары[i];
    const пр = м.бары[i - 1];
    тр.push(пр ? Math.max(б.h - б.l, Math.abs(б.h - пр.c), Math.abs(б.l - пр.c)) : б.h - б.l);
    сумма += тр[i];
    if (i >= 48) сумма -= тр[i - 48];
    ряд[i] = сумма / Math.min(i + 1, 48);
  }
  atr.set(м.символ, ряд);
}

const ось = [...new Set(ряды.flatMap((м) => м.бары.map((б) => б.t)))].sort((а, б) => а - б);
let капитал = СТАРТ;
const поз: Поз[] = [];
let пик = СТАРТ;
let просадка = 0;
let сделок = 0;
let побед = 0;
let прибыль = 0;
let убыток = 0;

const эквити = (t: number) => {
  let оценка = капитал;
  for (const п of поз) {
    const i = индекс.get(п.символ)?.get(t);
    const б = i == null ? undefined : карта.get(п.символ)?.[i];
    if (!б) continue;
    const валово = п.лонг ? (б.c - п.вход) * п.колво : (п.вход - б.c) * п.колво;
    оценка += валово - (п.вход + б.c) * п.колво * КОМИССИЯ;
  }
  return оценка;
};

for (const t of ось) {
  for (let n = поз.length - 1; n >= 0; n -= 1) {
    const п = поз[n];
    const i = индекс.get(п.символ)?.get(t);
    const б = i == null ? undefined : карта.get(п.символ)?.[i];
    if (!б || i === п.бар0) continue;
    const стоп = п.лонг ? б.l <= п.sl : б.h >= п.sl;
    const тейк = п.лонг ? б.h >= п.tp : б.l <= п.tp;
    const время = i - п.бар0 >= ДЕРЖАТЬ;
    if (!стоп && !тейк && !время) continue;
    const цена = стоп ? п.sl : тейк ? п.tp : б.c;
    const валово = п.лонг ? (цена - п.вход) * п.колво : (п.вход - цена) * п.колво;
    const комиссия = (п.вход + цена) * п.колво * КОМИССИЯ;
    const чистый = валово - комиссия;
    капитал += чистый;
    сделок += 1;
    if (чистый > 0) {
      побед += 1;
      прибыль += чистый;
    } else убыток += чистый;
    поз.splice(n, 1);
  }

  const новые: Сигнал[] = [];
  for (const м of ряды) {
    const i = индекс.get(м.символ)?.get(t);
    if (i == null || поз.some((п) => п.символ === м.символ)) continue;
    const сигнал = сигналыНаБаре(м.бары, atr.get(м.символ)!, i, уровни.get(м.символ)!);
    if (сигнал) новые.push({ ...сигнал, символ: м.символ });
  }
  const деньги = эквити(t);
  for (const с of новые) {
    if (поз.length >= СЛОТОВ) break;
    const маржа = деньги * МАРЖА;
    const номинал = маржа * ПЛЕЧО;
    const занято = поз.reduce((с, п) => с + (п.колво * п.вход) / ПЛЕЧО, 0);
    if (!(номинал > 2) || занято + маржа > деньги) continue;
    const колво = номинал / с.цена;
    const i = индекс.get(с.символ)!.get(t)!;
    поз.push({ символ: с.символ, лонг: с.лонг, вход: с.цена, sl: с.sl, tp: с.tp, колво, t0: t, бар0: i });
  }
  const оценка = эквити(t);
  пик = Math.max(пик, оценка);
  просадка = Math.max(просадка, пик - оценка);
}

const финал = эквити(ось[ось.length - 1] ?? до);
const дата = (t: number) => new Date(t * 1000).toISOString().slice(0, 16).replace("T", " ");
console.log(`окно ${дата(от)} → ${дата(до)}, монет ${ряды.length}, 5m, только пробой уровня`);
console.log(`100 → ${финал.toFixed(2)} USDT (${финал >= 100 ? "+" : ""}${((финал / 100 - 1) * 100).toFixed(1)}%)`);
console.log(
  `сделок ${сделок}, в плюс ${сделок ? Math.round((побед / сделок) * 100) : 0}%, прибыль ${прибыль.toFixed(2)}, убыток ${убыток.toFixed(2)}, просадка ${((просадка / пик) * 100).toFixed(0)}%, ещё открыто ${поз.length}`
);
console.log("маржа 10% эквити, плечо 5, одновременно до 3 позиций, тейк 1.5 стопа, комиссия 0.05% на сторону");
