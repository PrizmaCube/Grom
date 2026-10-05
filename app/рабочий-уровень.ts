/**
 * Уровень скальпера — прямая через вершины свечей.
 * Хаи дают сопротивление, лои — поддержку. Горизонталь или наклонка.
 * Самый сильный — тот, на котором лежит больше вершин. На график и в разбор идёт один.
 */
import { найтиНаклонныеУровни, type НаклонныйУровень } from "@/библиотека/наклоны";
import { среднийХод, type ЛокальныйУровень } from "./уровни";

type Бар = { time: number | string; high: number; low: number; close: number };
type Вершина = { i: number; time: number; price: number; kind: "high" | "low" };

export type РабочийУровень = {
  горизонты: ЛокальныйУровень[];
  наклоны: НаклонныйУровень[];
};

/** Только свежая структура: последние 90 свечей. На 1m это полтора часа. */
export const СВЕЧЕЙ_УРОВНЯ = 90;

function секунды(time: number | string): number {
  const n = Number(time);
  if (!(n > 0)) return 0;
  return n > 10_000_000_000 ? Math.floor(n / 1000) : Math.floor(n);
}

/**
 * Вершина — хай или лой, который крайний среди соседних свечей.
 * Период 2, а не 4: на минутке полка перед пробоем — это ряд коротких лоёв, их нельзя пропустить.
 */
function вершины(бары: Бар[]): Вершина[] {
  const n = бары.length;
  const out: Вершина[] = [];
  for (let i = 1; i < n - 1; i += 1) {
    const time = секунды(бары[i].time);
    if (бары[i].high >= бары[i - 1].high && бары[i].high >= бары[i + 1].high) {
      out.push({ i, time, price: бары[i].high, kind: "high" });
    }
    if (бары[i].low <= бары[i - 1].low && бары[i].low <= бары[i + 1].low) {
      out.push({ i, time, price: бары[i].low, kind: "low" });
    }
  }
  return out;
}

/** Горизонталь: сколько хаев или лоёв лежат на одной цене. Между касаниями хотя бы 2 свечи. */
function лучшаяГоризонталь(точки: Вершина[], kind: "high" | "low", допуск: number): (ЛокальныйУровень & { последний: number }) | null {
  const свои = точки.filter((т) => т.kind === kind);
  let лучший: (ЛокальныйУровень & { последний: number }) | null = null;
  for (const семя of свои) {
    const группа = свои
      .filter((т) => Math.abs(т.price - семя.price) <= допуск)
      .sort((а, б) => а.i - б.i);
    const касания: Вершина[] = [];
    for (const т of группа) {
      if (касания.length && т.i - касания[касания.length - 1].i < 2) continue;
      касания.push(т);
    }
    if (касания.length < 3) continue;
    const цены = касания.map((т) => т.price).sort((а, б) => а - б);
    const price = цены[цены.length >> 1];
    const первый = касания[0];
    const последний = касания[касания.length - 1].i;
    if (
      !лучший ||
      касания.length > (лучший.касания ?? 0) ||
      (касания.length === (лучший.касания ?? 0) && последний > (лучший.последний ?? 0))
    ) {
      лучший = { time: первый.time as ЛокальныйУровень["time"], price, kind, касания: касания.length, последний };
    }
  }
  return лучший;
}

/** Цена за последние бары перешла через полку — это пробой горизонтали, его и надо показать. */
function толькоЧтоПробили(бары: Бар[], price: number): boolean {
  const от = Math.max(1, бары.length - 15);
  for (let i = от; i < бары.length; i += 1) {
    const пред = бары[i - 1].close;
    const сейчас = бары[i].close;
    if ((пред - price) * (сейчас - price) < 0) return true;
  }
  return false;
}

export function ценаРабочегоУровня(уровень: РабочийУровень): number {
  return уровень.горизонты[0]?.price ?? уровень.наклоны[0]?.ценаНаКонце ?? 0;
}

export type РучнаяЛиния = { t0: number; p0: number; t1: number; p1: number };

const ручные = new Map<string, РучнаяЛиния | null>();

export function запомнитьРучнойУровень(символ: string, линия: РучнаяЛиния | null) {
  if (!символ) return;
  ручные.set(символ, линия);
  if (typeof window === "undefined") return;
  const ключ = `digash-уровень:${символ}`;
  if (!линия) window.localStorage.removeItem(ключ);
  else window.localStorage.setItem(ключ, JSON.stringify(линия));
}

export function ручнойУровень(символ: string): РучнаяЛиния | null {
  if (!символ) return null;
  if (ручные.has(символ)) return ручные.get(символ) ?? null;
  if (typeof window === "undefined") return null;
  try {
    const сырой = window.localStorage.getItem(`digash-уровень:${символ}`);
    const линия = сырой ? (JSON.parse(сырой) as РучнаяЛиния) : null;
    ручные.set(символ, линия);
    return линия && линия.p0 > 0 ? линия : null;
  } catch {
    return null;
  }
}

function индексПоВремени(бары: Бар[], время: number): number {
  let лучший = 0;
  let разница = Infinity;
  бары.forEach((б, i) => {
    const d = Math.abs(секунды(б.time) - время);
    if (d < разница) {
      разница = d;
      лучший = i;
    }
  });
  return лучший;
}

function изРучной(бары: Бар[], линия: РучнаяЛиния, цена: number): РабочийУровень {
  const плоско = Math.abs(линия.p1 - линия.p0) / линия.p0 < 0.0015;
  if (плоско) {
    return {
      горизонты: [{ time: линия.t0 as ЛокальныйУровень["time"], price: линия.p0, kind: цена >= линия.p0 ? "low" : "high", касания: 3 }],
      наклоны: [],
    };
  }
  const i0 = индексПоВремени(бары, линия.t0);
  const i1 = Math.max(i0 + 1, индексПоВремени(бары, линия.t1));
  const slope = (линия.p1 - линия.p0) / (i1 - i0);
  return {
    горизонты: [],
    наклоны: [
      {
        kind: slope >= 0 ? "low" : "high",
        i0,
        i1,
        t0: линия.t0,
        t1: линия.t1,
        p0: линия.p0,
        p1: линия.p1,
        slope,
        касания: 3,
        балл: 3,
        ценаНаКонце: линия.p0 + slope * (бары.length - 1 - i0),
        пробит: false,
        пробойI: -1,
        свежийПробой: false,
      },
    ],
  };
}

export function выбратьРабочийУровень(вход: Бар[], _ключ?: string): РабочийУровень {
  const символ = _ключ?.split(":")[0] ?? "";
  const ручная = ручнойУровень(символ);
  if (ручная && вход.length) return изРучной(вход, ручная, вход[вход.length - 1]?.close ?? ручная.p0);
  const окно = вход.slice(-СВЕЧЕЙ_УРОВНЯ);
  const сдвиг = вход.length - окно.length;
  if (окно.length < 24) return { горизонты: [], наклоны: [] };
  const цена = окно[окно.length - 1]?.close ?? 0;
  const atr = среднийХод(окно as Parameters<typeof среднийХод>[0]) || Math.max(цена * 0.002, 1e-8);
  const точки = вершины(окно);
  const допуск = Math.max(atr * 0.4, цена * 0.0012);
  const горизонтали = (["high", "low"] as const)
    .map((kind) => лучшаяГоризонталь(точки, kind, допуск))
    .filter((у): у is ЛокальныйУровень & { последний: number } => Boolean(у));
  // Свежая полка важнее старой линии с большим числом касаний: на NEAR основание пробоя — лои у цены, не далёкая наклонка.
  const свежие = горизонтали.filter((у) => окно.length - 1 - у.последний <= 25);
  const горизонт = (свежие.length ? свежие : горизонтали).sort((а, б) => (б.касания ?? 0) - (а.касания ?? 0))[0] ?? null;

  const наклоны = найтиНаклонныеУровни(
    окно.map((б) => ({ time: Number(б.time), high: б.high, low: б.low, close: б.close })),
    8
  );
  const наклон =
    [...наклоны].sort(
      (а, б) => б.касания - а.касания || Math.abs(а.ценаНаКонце - цена) - Math.abs(б.ценаНаКонце - цена)
    )[0] ?? null;

  const касанияНаклона = наклон?.касания ?? 0;
  const касанияГоризонта = горизонт?.касания ?? 0;
  const пробойПолки = Boolean(горизонт && толькоЧтоПробили(окно, горизонт.price));
  const горизонтРядом = Boolean(
    горизонт && касанияГоризонта >= 3 && (пробойПолки || Math.abs(горизонт.price - цена) <= atr * 1.3)
  );
  const линия = наклон
    ? {
        ...наклон,
        i0: наклон.i0 + сдвиг,
        i1: наклон.i1 + сдвиг,
        пробойI: наклон.пробойI >= 0 ? наклон.пробойI + сдвиг : наклон.пробойI,
      }
    : null;
  if (горизонтРядом) return { горизонты: [горизонт!], наклоны: [] };
  if (линия && касанияНаклона > касанияГоризонта) return { горизонты: [], наклоны: [линия] };
  if (горизонт && касанияГоризонта >= касанияНаклона) return { горизонты: [горизонт], наклоны: [] };
  if (линия) return { горизонты: [], наклоны: [линия] };
  return { горизонты: [], наклоны: [] };
}
