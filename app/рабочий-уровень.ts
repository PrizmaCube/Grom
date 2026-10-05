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

const ПЕРИОД = 4;

function секунды(time: number | string): number {
  const n = Number(time);
  if (!(n > 0)) return 0;
  return n > 10_000_000_000 ? Math.floor(n / 1000) : Math.floor(n);
}

function вершины(бары: Бар[]): Вершина[] {
  const n = бары.length;
  const out: Вершина[] = [];
  const конец = n - 1 - ПЕРИОД;
  for (let i = ПЕРИОД; i <= конец; i += 1) {
    let хай = true;
    let лой = true;
    for (let k = i - ПЕРИОД; k <= i + ПЕРИОД; k += 1) {
      if (k === i) continue;
      if (бары[k].high > бары[i].high) хай = false;
      if (бары[k].low < бары[i].low) лой = false;
    }
    const time = секунды(бары[i].time);
    if (хай) out.push({ i, time, price: бары[i].high, kind: "high" });
    if (лой) out.push({ i, time, price: бары[i].low, kind: "low" });
  }
  return out;
}

/** Горизонталь: сколько хаев или лоёв лежат на одной цене. */
function лучшаяГоризонталь(точки: Вершина[], kind: "high" | "low", допуск: number): ЛокальныйУровень | null {
  const свои = точки.filter((т) => т.kind === kind);
  let лучший: ЛокальныйУровень | null = null;
  for (const семя of свои) {
    const группа = свои.filter((т) => Math.abs(т.price - семя.price) <= допуск);
    if (группа.length < 2) continue;
    const цены = группа.map((т) => т.price).sort((а, б) => а - б);
    const price = цены[цены.length >> 1];
    const первый = группа.reduce((а, б) => (а.i < б.i ? а : б));
    if (!лучший || группа.length > (лучший.касания ?? 0)) {
      лучший = { time: первый.time as ЛокальныйУровень["time"], price, kind, касания: группа.length };
    }
  }
  return лучший;
}

export function ценаРабочегоУровня(уровень: РабочийУровень): number {
  return уровень.горизонты[0]?.price ?? уровень.наклоны[0]?.ценаНаКонце ?? 0;
}

export function выбратьРабочийУровень(окно: Бар[], _ключ?: string): РабочийУровень {
  if (окно.length < 24) return { горизонты: [], наклоны: [] };
  const цена = окно[окно.length - 1]?.close ?? 0;
  const atr = среднийХод(окно as Parameters<typeof среднийХод>[0]) || Math.max(цена * 0.002, 1e-8);
  const точки = вершины(окно);
  const допуск = atr * 0.32;
  const горизонтали = (["high", "low"] as const)
    .map((kind) => лучшаяГоризонталь(точки, kind, допуск))
    .filter((у): у is ЛокальныйУровень => Boolean(у));
  const горизонт = горизонтали.sort((а, б) => (б.касания ?? 0) - (а.касания ?? 0))[0] ?? null;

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
  if (наклон && касанияНаклона > касанияГоризонта) return { горизонты: [], наклоны: [наклон] };
  if (горизонт && касанияГоризонта >= касанияНаклона) return { горизонты: [горизонт], наклоны: [] };
  if (наклон) return { горизонты: [], наклоны: [наклон] };
  return { горизонты: [], наклоны: [] };
}
