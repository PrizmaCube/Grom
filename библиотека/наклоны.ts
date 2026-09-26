/** Реальные наклонные уровни: линия через подтверждённые свинги с ≥2 касаниями. */

export type БарНаклона = { time: number; open?: number; high: number; low: number; close: number };

export type НаклонныйУровень = {
  kind: "high" | "low";
  i0: number;
  i1: number;
  /** unix sec для lightweight-charts */
  t0: number;
  t1: number;
  p0: number;
  p1: number;
  /** цена / бар */
  slope: number;
  касания: number;
  балл: number;
  /** цена линии на последнем баре */
  ценаНаКонце: number;
  пробит: boolean;
};

/** Точки линии: от первой вершины (i0) до актуальной свечи включительно. */
export function точкиНаклона(
  н: НаклонныйУровень,
  бары: { time: number | string }[]
): { time: number; value: number }[] {
  if (!бары.length || н.i0 < 0 || н.i0 >= бары.length) return [];
  const out: { time: number; value: number }[] = [];
  for (let i = н.i0; i < бары.length; i += 1) {
    const сырое = Number(бары[i].time);
    if (!(сырое > 0)) continue;
    const time = сырое > 10_000_000_000 ? Math.floor(сырое / 1000) : Math.floor(сырое);
    out.push({ time, value: н.p0 + н.slope * (i - н.i0) });
  }
  return out;
}

type Свинг = { i: number; time: number; price: number; kind: "high" | "low" };

function atr(бары: БарНаклона[]): number {
  if (бары.length < 3) return 0;
  const хвост = бары.slice(-Math.min(бары.length - 1, 48));
  let сумма = 0;
  for (let i = 1; i < хвост.length; i += 1) {
    const пр = хвост[i - 1];
    const б = хвост[i];
    сумма += Math.max(б.high - б.low, Math.abs(б.high - пр.close), Math.abs(б.low - пр.close));
  }
  return сумма / (хвост.length - 1);
}

function какСек(время: number): number {
  if (!(время > 0)) return 0;
  return время > 10_000_000_000 ? Math.floor(время / 1000) : Math.floor(время);
}

/** Локальные экстремумы с подтверждением соседними барами. */
export function найтиСвинги(бары: БарНаклона[], период = 4): Свинг[] {
  const n = бары.length;
  if (n < период * 2 + 8) return [];
  const ход = atr(бары);
  if (!(ход > 0)) return [];
  const минВыступ = ход * 0.5;
  const конец = n - 1 - период;
  const сырые: Свинг[] = [];

  for (let i = период; i <= конец; i += 1) {
    let хай = true;
    let лой = true;
    let пол = бары[i].low;
    let потолок = бары[i].high;
    for (let k = i - период; k <= i + период; k += 1) {
      if (k === i) continue;
      if (k < i) {
        if (бары[k].high > бары[i].high) хай = false;
        if (бары[k].low < бары[i].low) лой = false;
      } else {
        if (бары[k].high >= бары[i].high) хай = false;
        if (бары[k].low <= бары[i].low) лой = false;
      }
      if (бары[k].low < пол) пол = бары[k].low;
      if (бары[k].high > потолок) потолок = бары[k].high;
    }
    if (хай && бары[i].high - пол >= минВыступ) {
      сырые.push({ i, time: какСек(Number(бары[i].time)), price: бары[i].high, kind: "high" });
    }
    if (лой && потолок - бары[i].low >= минВыступ) {
      сырые.push({ i, time: какСек(Number(бары[i].time)), price: бары[i].low, kind: "low" });
    }
  }
  return сырые;
}

export function ценаНаклона(н: НаклонныйУровень, i: number): number {
  return н.p0 + н.slope * (i - н.i0);
}

/**
 * Наклонные уровни только из реальных свингов:
 * — минимум 2 пивота одного типа;
 * — заметный наклон (не горизонталь «из пальца»);
 * — доп. касания в допуске ATR;
 * — не пробита серией закрытий.
 */
export function найтиНаклонныеУровни(бары: БарНаклона[], лимит = 2): НаклонныйУровень[] {
  const n = бары.length;
  if (n < 30) return [];
  const ход = atr(бары);
  if (!(ход > 0)) return [];
  const свинги = найтиСвинги(бары, 4);
  if (свинги.length < 3) return [];

  const допускКасания = ход * 0.42;
  const минРазносБаров = 6;
  const минНаклонАтр = 0.45; // |Δprice| за отрезок
  const максSlopeНаБар = ход * 0.9;
  const lastI = n - 1;
  const цена = бары[lastI].close;
  const кандидаты: НаклонныйУровень[] = [];

  for (const kind of ["high", "low"] as const) {
    const точки = свинги.filter((с) => с.kind === kind);
    if (точки.length < 2) continue;

    for (let a = 0; a < точки.length; a += 1) {
      for (let b = a + 1; b < точки.length; b += 1) {
        const п0 = точки[a];
        const п1 = точки[b];
        const di = п1.i - п0.i;
        if (di < минРазносБаров) continue;
        const dp = п1.price - п0.price;
        if (Math.abs(dp) < ход * минНаклонАтр) continue; // почти горизонт — это не наклон
        const slope = dp / di;
        if (Math.abs(slope) > максSlopeНаБар) continue;

        // Цена линии в точке i
        const y = (i: number) => п0.price + slope * (i - п0.i);

        // Касания других свингов того же типа
        let касания = 2;
        for (const т of точки) {
          if (т.i === п0.i || т.i === п1.i) continue;
          if (т.i < п0.i - 2) continue;
          if (Math.abs(т.price - y(т.i)) <= допускКасания) касания += 1;
        }

        // Пробой: закрытия за линией в сторону «слома» (high → вверх, low → вниз)
        let сквозь = 0;
        let касанияБарами = 0;
        let последнееКасание = -999;
        for (let i = п0.i; i <= lastI; i += 1) {
          const б = бары[i];
          const ур = y(i);
          const вЗоне = б.low <= ур + допускКасания && б.high >= ур - допускКасания;
          if (вЗоне && i - последнееКасание >= 3) {
            касанияБарами += 1;
            последнееКасание = i;
          }
          if (i <= п1.i + 1) continue;
          if (kind === "high" && б.close > ур + допускКасания * 1.15) сквозь += 1;
          if (kind === "low" && б.close < ур - допускКасания * 1.15) сквозь += 1;
        }
        const пробит = сквозь >= 4;
        if (пробит && касания < 3) continue;

        const ценаНаКонце = y(lastI);
        const дист = Math.abs(ценаНаКонце - цена) / ход;
        if (дист > 4.5) continue;

        // Живая роль: поддержка только под/у цены, сопротивление — над/у цены.
        // Исторически пробитые линии (цена уже на другой стороне) — резко режем балл.
        const сПравильнойСтороны =
          kind === "high" ? ценаНаКонце >= цена - ход * 0.08 : ценаНаКонце <= цена + ход * 0.08;
        if (!сПравильнойСтороны && !пробит) continue;
        if (!сПравильнойСтороны && пробит) continue; // мёртвая линия — не в мозг и не в топ отрисовки

        const свежесть = п1.i / lastI;
        // Не тянем линию «через весь график»: якорь — не раньше ~120 баров.
        if (п0.i < lastI - 120) continue;

        const балл =
          касания * 2.4 +
          Math.min(3, касанияБарами) * 0.55 +
          (пробит ? -3.5 : 1.3) +
          свежесть * 2.0 +
          (дист < 1.0 ? (1.0 - дист) * 1.8 : 0) -
          Math.min(1.5, Math.abs(slope) / (ход + 1e-12) * 0.2) +
          (сПравильнойСтороны ? 1.2 : -2) +
          // Чем ближе первая вершина к «сейчас» — тем лучше для скальпа.
          Math.max(0, 1.2 - (lastI - п0.i) / 100);

        кандидаты.push({
          kind,
          i0: п0.i,
          i1: п1.i,
          t0: п0.time,
          t1: п1.time,
          p0: п0.price,
          p1: п1.price,
          slope,
          касания,
          балл,
          ценаНаКонце,
          пробит,
        });
      }
    }
  }

  if (!кандидаты.length) return [];

  // Лучшая high + лучшая low, без дублей почти одинакового наклона
  кандидаты.sort((а, б) => б.балл - а.балл);
  const выбранные: НаклонныйУровень[] = [];
  for (const к of кандидаты) {
    if (выбранные.length >= лимит) break;
    if (выбранные.some((у) => у.kind === к.kind && Math.abs(у.ценаНаКонце - к.ценаНаКонце) < ход * 0.5)) continue;
    // не две почти параллельные одного типа
    if (
      выбранные.some(
        (у) =>
          у.kind === к.kind &&
          Math.abs(у.slope - к.slope) / (Math.abs(у.slope) + Math.abs(к.slope) + 1e-12) < 0.25 &&
          Math.abs(у.ценаНаКонце - к.ценаНаКонце) < ход * 1.2
      )
    ) {
      continue;
    }
    выбранные.push(к);
  }

  // Если лимит 2 — предпочитаем по одной каждой стороны
  if (лимит >= 2) {
    const high = кандидаты.find((к) => к.kind === "high");
    const low = кандидаты.find((к) => к.kind === "low");
    const пара: НаклонныйУровень[] = [];
    if (high) пара.push(high);
    if (low && (!high || Math.abs(low.ценаНаКонце - high.ценаНаКонце) > ход * 0.35)) пара.push(low);
    if (пара.length >= выбранные.length) return пара.slice(0, лимит);
  }

  return выбранные.slice(0, лимит);
}
