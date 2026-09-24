export type ПлотностьСтакана = { цена: number; объёмUsdt: number; сторона: "bid" | "ask" };

type УровеньСтакана = { цена: number; объём: number; usdt: number; сторона: "bid" | "ask" };

function число(значение: unknown, запас = 0): number {
  const n = Number(значение);
  return Number.isFinite(n) ? n : запас;
}

function разобратьУровниСтакана(ряд: unknown, сторона: "bid" | "ask", лимит = 200): УровеньСтакана[] {
  if (!Array.isArray(ряд)) return [];
  const уровни: УровеньСтакана[] = [];
  for (const сырой of ряд.slice(0, лимит)) {
    const цена = Array.isArray(сырой) ? число(сырой[0]) : число((сырой as { price?: unknown }).price);
    const объём = Array.isArray(сырой) ? число(сырой[1]) : число((сырой as { qty?: unknown; size?: unknown }).qty ?? (сырой as { size?: unknown }).size);
    if (!(цена > 0) || !(объём > 0)) continue;
    уровни.push({ цена, объём, usdt: цена * объём, сторона });
  }
  return уровни;
}

function слитьПлотности(уровни: УровеньСтакана[], mid: number): ПлотностьСтакана[] {
  if (!уровни.length || !(mid > 0)) return [];
  const допуск = mid * (mid >= 100 ? 0.0004 : mid >= 1 ? 0.0009 : 0.0025);
  const отсортированные = [...уровни].sort((а, б) => а.цена - б.цена);
  const кластеры: { цена: number; usdt: number; ядро: number; сторона: "bid" | "ask" }[] = [];
  for (const у of отсортированные) {
    const последний = кластеры[кластеры.length - 1];
    if (последний && Math.abs(у.цена - последний.цена) <= допуск && у.сторона === последний.сторона) {
      const сумма = последний.usdt + у.usdt;
      последний.цена = (последний.цена * последний.usdt + у.цена * у.usdt) / (сумма || 1);
      последний.usdt = сумма;
      if (у.usdt > последний.ядро) последний.ядро = у.usdt;
    } else {
      кластеры.push({ цена: у.цена, usdt: у.usdt, ядро: у.usdt, сторона: у.сторона });
    }
  }
  return кластеры.map((к) => ({ цена: к.цена, объёмUsdt: к.usdt, сторона: к.сторона }));
}

export function плотностиИзГлубины(биды: unknown, аски: unknown, лимит = 12): ПлотностьСтакана[] {
  const bidСырые = разобратьУровниСтакана(биды, "bid", 200);
  const askСырые = разобратьУровниСтакана(аски, "ask", 200);
  // Не полагаемся на порядок биржи: best bid = max, best ask = min.
  const bid = [...bidСырые].sort((а, б) => б.цена - а.цена);
  const ask = [...askСырые].sort((а, б) => а.цена - б.цена);
  const лучшийБид = bid[0]?.цена ?? 0;
  const лучшийАск = ask[0]?.цена ?? 0;
  const mid = лучшийБид > 0 && лучшийАск > 0 ? (лучшийБид + лучшийАск) / 2 : лучшийБид || лучшийАск;
  const все = [...слитьПлотности(bid, mid), ...слитьПлотности(ask, mid)].sort((а, б) => б.объёмUsdt - а.объёмUsdt);
  const выбранные: ПлотностьСтакана[] = [];
  const минРазнос = mid * 0.0015;
  for (const п of все) {
    if (выбранные.length >= лимит) break;
    if (выбранные.some((у) => Math.abs(у.цена - п.цена) < минРазнос)) continue;
    выбранные.push(п);
  }
  return выбранные;
}
