/**
 * Движок бэктеста по свечам: вход на следующей свече (рынок / стоп-ордер / лимитка),
 * SL/TP внутри свечи (если задеты оба — считаем, что сначала стоп), выход по правилу на открытии следующей.
 */
import fs from "node:fs";
import path from "node:path";

export type Бар = { t: number; o: number; h: number; l: number; c: number; v: number };

export const КОМИССИЯ_ТЕЙКЕР = 0.0005;
export const КОМИССИЯ_МЕЙКЕР = 0.0002;
export const ПРОСКАЛЬЗЫВАНИЕ = 0.0002;
/** Можно менять для стресс-тестов. */
export const ИЗДЕРЖКИ = { тейкер: КОМИССИЯ_ТЕЙКЕР, мейкер: КОМИССИЯ_МЕЙКЕР, проскальзывание: ПРОСКАЛЬЗЫВАНИЕ };

export const ПАПКА_ДАННЫХ = path.join(__dirname, "..", "данные");

export function загрузить(символ: string, тф: string): Бар[] {
  const файл = path.join(ПАПКА_ДАННЫХ, `${символ}_${тф}.json`);
  if (!fs.existsSync(файл)) return [];
  const сырые = JSON.parse(fs.readFileSync(файл, "utf8")) as number[][];
  return сырые.map(([t, o, h, l, c, v]) => ({ t, o, h, l, c, v })).filter((б) => б.o > 0 && б.h >= б.l);
}

export function символыСДанными(тф: string): string[] {
  if (!fs.existsSync(ПАПКА_ДАННЫХ)) return [];
  return fs
    .readdirSync(ПАПКА_ДАННЫХ)
    .filter((ф) => ф.endsWith(`_${тф}.json`))
    .map((ф) => ф.slice(0, -`_${тф}.json`.length));
}

/** Заявка на следующую свечу. */
export type Заявка = {
  лонг: boolean;
  вид: "рынок" | "стоп" | "лимит";
  /** Цена стоп-входа или лимитки. */
  цена?: number;
  sl: number;
  tp?: number;
  /** Выйти по рынку после стольких свечей. */
  максСвечей?: number;
};

export type Позиция = {
  лонг: boolean;
  вход: number;
  sl: number;
  tp?: number;
  iВход: number;
  максСвечей?: number;
  комиссияВхода: number;
};

export type Сделка = {
  лонг: boolean;
  iВход: number;
  iВыход: number;
  tВход: number;
  вход: number;
  выход: number;
  /** Доходность на номинал после комиссий. */
  r: number;
  /** В рисках (1R = расстояние до стопа на входе). */
  rR: number;
  причина: "sl" | "tp" | "время" | "правило" | "конец";
};

export type Стратегия = {
  /** Сколько свечей нужно для расчёта индикаторов. */
  прогрев: number;
  /** После закрытия свечи i без позиции: заявка на свечу i+1. */
  вход(i: number): Заявка | null;
  /** После закрытия свечи i в позиции: true — выйти на открытии i+1. Можно двигать стоп. */
  выход?(i: number, п: Позиция): boolean;
};

export function прогнать(бары: Бар[], стратегия: Стратегия, от = 0, до = бары.length): Сделка[] {
  const сделки: Сделка[] = [];
  let п: Позиция | null = null;
  let заявка: Заявка | null = null;
  const закрыть = (i: number, цена: number, причина: Сделка["причина"], комиссияВыхода: number) => {
    if (!п) return;
    const грязная = п.лонг ? цена / п.вход - 1 : 1 - цена / п.вход;
    const r = грязная - п.комиссияВхода - комиссияВыхода;
    const риск = Math.abs(п.вход - п.sl) / п.вход || 1e-9;
    сделки.push({ лонг: п.лонг, iВход: п.iВход, iВыход: i, tВход: бары[п.iВход].t, вход: п.вход, выход: цена, r, rR: r / риск, причина });
    п = null;
  };
  const начало = Math.max(от, стратегия.прогрев);
  for (let i = начало; i < до; i += 1) {
    const б = бары[i];
    // 1) исполнение заявки, выставленной на закрытии i-1
    if (!п && заявка) {
      const з = заявка;
      заявка = null;
      let цена: number | null = null;
      let комиссия = ИЗДЕРЖКИ.тейкер + ИЗДЕРЖКИ.проскальзывание;
      if (з.вид === "рынок") цена = з.лонг ? б.o * (1 + ИЗДЕРЖКИ.проскальзывание) : б.o * (1 - ИЗДЕРЖКИ.проскальзывание);
      else if (з.вид === "стоп" && з.цена) {
        if (з.лонг && б.h >= з.цена) цена = Math.max(б.o, з.цена) * (1 + ИЗДЕРЖКИ.проскальзывание);
        if (!з.лонг && б.l <= з.цена) цена = Math.min(б.o, з.цена) * (1 - ИЗДЕРЖКИ.проскальзывание);
      } else if (з.вид === "лимит" && з.цена) {
        // Лимитка исполнена, только если цену прошли насквозь (касание не гарантирует очередь).
        if (з.лонг && б.l < з.цена) цена = Math.min(б.o, з.цена);
        if (!з.лонг && б.h > з.цена) цена = Math.max(б.o, з.цена);
        комиссия = ИЗДЕРЖКИ.мейкер;
      }
      if (цена != null && (з.лонг ? з.sl < цена : з.sl > цена)) {
        п = { лонг: з.лонг, вход: цена, sl: з.sl, tp: з.tp, iВход: i, максСвечей: з.максСвечей, комиссияВхода: комиссия };
        комиссия = 0;
      }
    }
    // 2) стоп/тейк внутри свечи (стоп первым)
    if (п) {
      const поз: Позиция = п;
      const стопЗадет = поз.лонг ? б.l <= поз.sl : б.h >= поз.sl;
      const тейкЗадет = поз.tp != null && (поз.лонг ? б.h >= поз.tp : б.l <= поз.tp);
      if (стопЗадет) {
        const цена = поз.лонг ? Math.min(б.o, поз.sl) * (1 - ИЗДЕРЖКИ.проскальзывание) : Math.max(б.o, поз.sl) * (1 + ИЗДЕРЖКИ.проскальзывание);
        закрыть(i, цена, "sl", ИЗДЕРЖКИ.тейкер);
      } else if (тейкЗадет && поз.tp != null) {
        const цена = поз.лонг ? Math.max(б.o, поз.tp) : Math.min(б.o, поз.tp);
        закрыть(i, цена, "tp", ИЗДЕРЖКИ.мейкер);
      }
    }
    // 3) правило выхода / время — на открытии следующей свечи
    if (п && i + 1 < до) {
      const поз: Позиция = п;
      const поВремени = поз.максСвечей != null && i - поз.iВход + 1 >= поз.максСвечей;
      const поПравилу = стратегия.выход?.(i, поз) ?? false;
      if (поВремени || поПравилу) {
        const сл = бары[i + 1].o;
        const цена = поз.лонг ? сл * (1 - ИЗДЕРЖКИ.проскальзывание) : сл * (1 + ИЗДЕРЖКИ.проскальзывание);
        // Выход на открытии i+1 учитываем как сделку, закрытую на i+1; новую заявку на i+1 не ставим.
        закрыть(i + 1, цена, поВремени ? "время" : "правило", ИЗДЕРЖКИ.тейкер);
        continue;
      }
    }
    // 4) новая заявка
    if (!п && i + 1 < до) заявка = стратегия.вход(i);
  }
  if (п) {
    const поз: Позиция = п;
    закрыть(до - 1, бары[до - 1].c, "конец", ИЗДЕРЖКИ.тейкер + ИЗДЕРЖКИ.проскальзывание);
    void поз;
  }
  return сделки;
}

export type Метрики = {
  сделок: number;
  побед: number;
  сумма: number;
  средняя: number;
  pf: number;
  просадка: number;
  шарп: number;
  /** Доля положительных месяцев. */
  месяцевПлюс: number;
  месяцев: number;
};

export function метрики(сделки: Сделка[]): Метрики {
  const n = сделки.length;
  if (!n) return { сделок: 0, побед: 0, сумма: 0, средняя: 0, pf: 0, просадка: 0, шарп: 0, месяцевПлюс: 0, месяцев: 0 };
  let сумма = 0;
  let плюс = 0;
  let минус = 0;
  let пик = 0;
  let просадка = 0;
  for (const с of сделки) {
    сумма += с.r;
    if (с.r > 0) плюс += с.r;
    else минус -= с.r;
    пик = Math.max(пик, сумма);
    просадка = Math.max(просадка, пик - сумма);
  }
  const средняя = сумма / n;
  const дисп = сделки.reduce((а, с) => а + (с.r - средняя) ** 2, 0) / Math.max(1, n - 1);
  const поМесяцам = new Map<string, number>();
  for (const с of сделки) {
    const м = new Date(с.tВход * 1000).toISOString().slice(0, 7);
    поМесяцам.set(м, (поМесяцам.get(м) ?? 0) + с.r);
  }
  const мес = [...поМесяцам.values()];
  return {
    сделок: n,
    побед: сделки.filter((с) => с.r > 0).length / n,
    сумма,
    средняя,
    pf: минус > 0 ? плюс / минус : плюс > 0 ? 99 : 0,
    просадка,
    шарп: дисп > 0 ? (средняя / Math.sqrt(дисп)) * Math.sqrt(n) : 0,
    месяцевПлюс: мес.filter((x) => x > 0).length / Math.max(1, мес.length),
    месяцев: мес.length,
  };
}

// ——— индикаторы ———
export function atr(бары: Бар[], n: number): number[] {
  const out = new Array<number>(бары.length).fill(NaN);
  let s = 0;
  for (let i = 1; i < бары.length; i += 1) {
    const б = бары[i];
    const пр = бары[i - 1].c;
    const tr = Math.max(б.h - б.l, Math.abs(б.h - пр), Math.abs(б.l - пр));
    if (i <= n) {
      s += tr;
      if (i === n) out[i] = s / n;
    } else {
      out[i] = (out[i - 1] * (n - 1) + tr) / n;
    }
  }
  return out;
}

export function sma(значения: number[], n: number): number[] {
  const out = new Array<number>(значения.length).fill(NaN);
  let s = 0;
  for (let i = 0; i < значения.length; i += 1) {
    s += значения[i];
    if (i >= n) s -= значения[i - n];
    if (i >= n - 1) out[i] = s / n;
  }
  return out;
}

export function стандарт(значения: number[], n: number): number[] {
  const m = sma(значения, n);
  const out = new Array<number>(значения.length).fill(NaN);
  for (let i = n - 1; i < значения.length; i += 1) {
    let s = 0;
    for (let k = i - n + 1; k <= i; k += 1) s += (значения[k] - m[i]) ** 2;
    out[i] = Math.sqrt(s / n);
  }
  return out;
}

export function rsi(значения: number[], n: number): number[] {
  const out = new Array<number>(значения.length).fill(NaN);
  let up = 0;
  let dn = 0;
  for (let i = 1; i < значения.length; i += 1) {
    const д = значения[i] - значения[i - 1];
    const u = Math.max(0, д);
    const d = Math.max(0, -д);
    if (i <= n) {
      up += u / n;
      dn += d / n;
    } else {
      up = (up * (n - 1) + u) / n;
      dn = (dn * (n - 1) + d) / n;
    }
    if (i >= n) out[i] = dn === 0 ? 100 : 100 - 100 / (1 + up / dn);
  }
  return out;
}

export function максимум(бары: Бар[], n: number): number[] {
  const out = new Array<number>(бары.length).fill(NaN);
  for (let i = n - 1; i < бары.length; i += 1) {
    let м = -Infinity;
    for (let k = i - n + 1; k <= i; k += 1) м = Math.max(м, бары[k].h);
    out[i] = м;
  }
  return out;
}

export function минимум(бары: Бар[], n: number): number[] {
  const out = new Array<number>(бары.length).fill(NaN);
  for (let i = n - 1; i < бары.length; i += 1) {
    let м = Infinity;
    for (let k = i - n + 1; k <= i; k += 1) м = Math.min(м, бары[k].l);
    out[i] = м;
  }
  return out;
}

export function ema(значения: number[], n: number): number[] {
  const out = new Array<number>(значения.length).fill(NaN);
  const k = 2 / (n + 1);
  let e = значения[0];
  for (let i = 0; i < значения.length; i += 1) {
    e = i === 0 ? значения[0] : значения[i] * k + e * (1 - k);
    if (i >= n - 1) out[i] = e;
  }
  return out;
}
