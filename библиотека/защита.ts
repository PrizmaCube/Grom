/** Цена вложенного TP/SL BingX: число, JSON-строка или объект { stopPrice }. */
export function ценаЗащиты(значение: unknown): number {
  if (typeof значение === "number") return значение > 0 ? значение : 0;
  if (typeof значение === "string") {
    const прямо = Number(значение);
    if (прямо > 0) return прямо;
    try {
      return ценаЗащиты(JSON.parse(значение));
    } catch {
      return 0;
    }
  }
  if (значение && typeof значение === "object") {
    const о = значение as Record<string, unknown>;
    const n = Number(о.stopPrice ?? о.price ?? о.triggerPrice);
    return Number.isFinite(n) && n > 0 ? n : 0;
  }
  return 0;
}

/** Ордер только закрывает позицию (reduceOnly / closePosition): лимитка-тейк, а не вход. */
export function закрывающийИзСырого(сырой: Record<string, unknown>): boolean {
  const да = (значение: unknown) => значение === true || String(значение ?? "").toLowerCase() === "true";
  return да(сырой.reduceOnly) || да(сырой.closePosition) || да(сырой.ro) || да(сырой.R);
}

/** TP и SL, прикреплённые к лимитке. Отдельных ордеров на бирже при этом нет. */
export function защитаИзСырого(сырой: Record<string, unknown>): { tp: number; sl: number } {
  return {
    tp: ценаЗащиты(сырой.takeProfit ?? сырой.takeProfitPrice ?? сырой.tp),
    sl: ценаЗащиты(сырой.stopLoss ?? сырой.stopLossPrice ?? сырой.sl),
  };
}
