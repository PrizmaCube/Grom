/**
 * Прогноз направления следующих 5 минутных свечей.
 * Веса — ансамбль из пяти сетей, обученный на ликвидных монетах.
 * BTC, ETH, SOL и XRP в обучение не входили: порог и цифра в шапке сняты с них.
 * Свечи рисуются только когда уверенность не ниже порога.
 */
import весаJson from "./прогноз-веса.json";

export type БарПрогноза = { time: number; open: number; high: number; low: number; close: number; volume?: number };

type Модель = {
  a_weight: number[][];
  a_bias: number[];
  b_weight: number[][];
  b_bias: number[];
  c_weight: number[][];
  c_bias: number[];
};

type Веса = {
  версия?: number;
  горизонт?: number;
  порог?: number;
  ход?: number;
  тест?: { точность?: number; покрытие?: number; все?: number };
  модели?: Модель[];
};

const М = весаJson as Веса;
const ПОРОГ = М.порог ?? 0.57;
const ГОРИЗОНТ = М.горизонт ?? 5;
const ЛАГИ = [1, 2, 3, 5, 8, 13, 21, 34];

export const ПРОГНОЗ_ГОРИЗОНТ = ГОРИЗОНТ;

function relu(x: number): number {
  return x > 0 ? x : 0;
}

function клип(x: number): number {
  return x < -8 ? -8 : x > 8 ? 8 : x;
}

function dense(вход: number[], вес: number[][], bias: number[]): number[] {
  return вес.map((строка, i) => строка.reduce((s, w, j) => s + w * вход[j], bias[i]));
}

function atrРяд(h: number[], l: number[], c: number[], n: number): number[] {
  const tr = new Array<number>(c.length);
  tr[0] = h[0] - l[0];
  for (let i = 1; i < c.length; i += 1) {
    tr[i] = Math.max(h[i] - l[i], Math.abs(h[i] - c[i - 1]), Math.abs(l[i] - c[i - 1]));
  }
  const out = new Array<number>(c.length);
  let acc = 0;
  for (let i = 0; i < c.length; i += 1) {
    acc += tr[i];
    if (i >= n) acc -= tr[i - n];
    out[i] = acc / Math.min(i + 1, n);
  }
  return out;
}

function ema(c: number[], n: number): number[] {
  const k = 2 / (n + 1);
  const out = new Array<number>(c.length);
  out[0] = c[0];
  for (let i = 1; i < c.length; i += 1) out[i] = c[i] * k + out[i - 1] * (1 - k);
  return out;
}

function rsiНорм(c: number[], n = 14): number[] {
  const out = new Array<number>(c.length).fill(0);
  if (c.length <= n) return out;
  const gain = new Array<number>(c.length);
  const loss = new Array<number>(c.length);
  gain[0] = 0;
  loss[0] = 0;
  for (let i = 1; i < c.length; i += 1) {
    const d = c[i] - c[i - 1];
    gain[i] = d > 0 ? d : 0;
    loss[i] = d < 0 ? -d : 0;
  }
  let ag = 0;
  let al = 0;
  for (let i = 1; i <= n; i += 1) {
    ag += gain[i];
    al += loss[i];
  }
  ag /= n;
  al /= n;
  const rsiAt = (g: number, l: number) => {
    const rs = g / Math.max(l, 1e-12);
    return (100 - 100 / (1 + rs) - 50) / 50;
  };
  out[n] = rsiAt(ag, al);
  for (let i = n + 1; i < c.length; i += 1) {
    ag = (ag * (n - 1) + gain[i]) / n;
    al = (al * (n - 1) + loss[i]) / n;
    out[i] = rsiAt(ag, al);
  }
  return out;
}

function позицияДиапазона(h: number[], l: number[], c: number[], n: number): number[] {
  const out = new Array<number>(c.length);
  for (let i = 0; i < c.length; i += 1) {
    const a = Math.max(0, i - n + 1);
    let hi = h[a];
    let lo = l[a];
    for (let j = a + 1; j <= i; j += 1) {
      if (h[j] > hi) hi = h[j];
      if (l[j] < lo) lo = l[j];
    }
    out[i] = ((c[i] - lo) / (hi - lo + 1e-12)) * 2 - 1;
  }
  return out;
}

function серия(c: number[]): number[] {
  const s = new Array<number>(c.length).fill(0);
  let cur = 0;
  for (let i = 1; i < c.length; i += 1) {
    if (c[i] > c[i - 1]) cur = cur > 0 ? cur + 1 : 1;
    else if (c[i] < c[i - 1]) cur = cur < 0 ? cur - 1 : -1;
    else cur = 0;
    s[i] = Math.max(-6, Math.min(6, cur)) / 6;
  }
  return s;
}

function доляВверх(c: number[]): number[] {
  const up = new Array<number>(c.length).fill(0);
  for (let i = 1; i < c.length; i += 1) {
    up[i] = up[i - 1] + (c[i] > c[i - 1] ? 1 : 0);
    if (i >= 11) up[i] -= c[i - 10] > c[i - 11] ? 1 : 0;
  }
  return up.map((v) => (v / 10) * 2 - 1);
}

/** 25 признаков последней свечи — тот же порядок, что при обучении. */
export function векторПрогноза(бары: БарПрогноза[]): { x: number[]; atr: number; close: number } | null {
  const n = бары.length;
  if (n < 140 || М.версия !== 3) return null;
  const o = бары.map((б) => б.open);
  const h = бары.map((б) => б.high);
  const l = бары.map((б) => б.low);
  const c = бары.map((б) => б.close);
  const v = бары.map((б) => Math.max(б.volume ?? 0, 0));
  const a14 = atrРяд(h, l, c, 14);
  const a5 = atrРяд(h, l, c, 5);
  const e8 = ema(c, 8);
  const e21 = ema(c, 21);
  const e55 = ema(c, 55);
  const rsi = rsiНорм(c);
  const r30 = позицияДиапазона(h, l, c, 30);
  const r120 = позицияДиапазона(h, l, c, 120);
  const streak = серия(c);
  const up = доляВверх(c);
  const i = n - 1;
  const a = a14[i];
  if (!(a > 0) || !(c[i] > 0)) return null;
  let сумма = 0;
  const от = Math.max(0, n - 20);
  for (let k = от; k < n; k += 1) сумма += v[k];
  const sma = сумма / (n - от);
  const volz = Math.log(v[i] / Math.max(sma, 1e-9) + 1e-9);
  const доля = (Math.floor(бары[i].time) % 86400) / 86400;
  const сырой = [
    ...ЛАГИ.map((k) => (c[i] - c[i - k]) / a),
    (c[i] - e8[i]) / a,
    (c[i] - e21[i]) / a,
    (c[i] - e55[i]) / a,
    rsi[i],
    r30[i],
    r120[i],
    volz,
    a5[i] / a - 1,
    Math.sin(2 * Math.PI * доля),
    Math.cos(2 * Math.PI * доля),
    streak[i],
    (c[i] - o[i]) / a,
    (h[i] - Math.max(o[i], c[i])) / a,
    (Math.min(o[i], c[i]) - l[i]) / a,
    (h[i] - l[i]) / a,
    ((c[i] - l[i]) / Math.max(h[i] - l[i], 1e-12)) * 2 - 1,
    up[i],
  ];
  if (сырой.length !== 25) return null;
  const x = сырой.map((значение, j) => (j === 16 || j === 17 ? значение : клип(значение)));
  if (x.some((значение) => !Number.isFinite(значение))) return null;
  return { x, atr: a, close: c[i] };
}

export function прогнатьАнсамбль(x: number[]): { logit: number; p: number } | null {
  const модели = М.модели;
  if (!модели?.length) return null;
  let сумма = 0;
  for (const модель of модели) {
    const h1 = dense(x, модель.a_weight, модель.a_bias).map(relu);
    const h2 = dense(h1, модель.b_weight, модель.b_bias).map(relu);
    сумма += dense(h2, модель.c_weight, модель.c_bias)[0];
  }
  const logit = сумма / модели.length;
  return { logit, p: 1 / (1 + Math.exp(-logit)) };
}

/** Пять будущих 1m-свечей, если модель уверена. Иначе график не дорисовываем. */
export function прогнозСвечей(бары: БарПрогноза[], шагСек = 60): БарПрогноза[] {
  if (М.версия !== 3 || шагСек !== 60) return [];
  const подг = векторПрогноза(бары);
  if (!подг) return [];
  const ход = прогнатьАнсамбль(подг.x);
  if (!ход) return [];
  const уверенность = Math.max(ход.p, 1 - ход.p);
  if (уверенность < ПОРОГ) return [];
  const знак = ход.p >= 0.5 ? 1 : -1;
  const путь = знак * (М.ход ?? 1) * подг.atr;
  const t0 = Number(бары[бары.length - 1]?.time) || 0;
  const свечи: БарПрогноза[] = [];
  for (let k = 1; k <= ГОРИЗОНТ; k += 1) {
    const open = подг.close + (путь * (k - 1)) / ГОРИЗОНТ;
    const close = подг.close + (путь * k) / ГОРИЗОНТ;
    let high = Math.max(open, close) + подг.atr * 0.12;
    let low = Math.min(open, close) - подг.atr * 0.12;
    if (low <= 0) low = Math.min(open, close) * 0.999;
    high = Math.max(high, open, close);
    low = Math.min(low, open, close);
    свечи.push({ time: t0 + шагСек * k, open, high, low, close });
  }
  return свечи;
}

export function подписьПрогноза(): string {
  const т = М.тест;
  if (М.версия !== 3 || !т?.точность) return "прогноз 1м";
  return `прогноз ${ГОРИЗОНТ}×1м · ${(т.точность * 100).toFixed(0)}%`;
}

export function пояснениеПрогноза(): string {
  const т = М.тест;
  if (М.версия !== 3 || !т?.точность) return "прогноз следующих минутных свечей";
  const покрытие = т.покрытие != null ? Math.round(т.покрытие * 100) : 0;
  return `Рисуем ${ГОРИЗОНТ} минутных свечей, если уверенность от ${Math.round(ПОРОГ * 100)}%. На таких минутах направление этих ${ГОРИЗОНТ} минут верное в ${(т.точность * 100).toFixed(0)}% — это ${покрытие}% минут. Проверка на BTC, ETH, SOL и XRP, их не было в обучении.`;
}
