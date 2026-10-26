/**
 * Бот моментума: раз в час после закрытия свечи.
 *  demo — `часМоментума` ядра, ровно как в бэктесте (тот же симулятор: переоценка, перестройка части, комиссия);
 *  live — те же веса и количества частей, а на бирже — рыночные ордера на разницу «цель − факт».
 * Данные: часовые свечи BingX по кандидатам (топ тикера по обороту + всё, что держим), 1440 часов.
 */
import {
  выставитьОрдер,
  поставитьПлечо,
  получитьБаланс,
  получитьСвечи,
  снимокСчёта,
  снимокТорговли,
  спекаКонтракта,
} from "@/библиотека/биржа";
import type { Конфиг } from "@/ядро/конфиг";
import {
  капитал,
  матрицаИзСвечей,
  переоценить,
  перестроить,
  позицииПортфеля,
  траншЧаса,
  весаМоментума,
  ценыЧаса,
  часМоментума,
  ЧАС,
  type Матрица,
  type СостояниеМоментума,
  type ЗаписьМоментума,
} from "@/ядро/моментум";

const ИСТОРИЯ_ЧАСОВ = 1440;

async function повтор<T>(ф: () => Promise<T>, попыток = 3): Promise<T> {
  for (let п = 0; ; п += 1) {
    try {
      return await ф();
    } catch (e) {
      if (п >= попыток - 1) throw e;
      await new Promise((r) => setTimeout(r, 3000 * (п + 1)));
    }
  }
}

/** Кандидаты по тикеру BingX (24 ч оборот) — как `кандидатов` в ядре. */
export async function кандидатыТикера(к: Конфиг): Promise<string[]> {
  const ответ = (await (await fetch("https://open-api.bingx.com/openApi/swap/v2/quote/ticker", { cache: "no-store" })).json()) as {
    data?: { symbol: string; quoteVolume: string }[];
  };
  return (ответ.data ?? [])
    .filter((т) => /^[A-Z0-9]+-USDT$/.test(т.symbol) && !/^NC/.test(т.symbol))
    .sort((а, б) => Number(б.quoteVolume) - Number(а.quoteVolume))
    .slice(0, к.моментум.кандидатов)
    .map((т) => т.symbol);
}

/** Матрица часовых свечей по монетам: последние 1440 закрытых часов до T. */
export async function матрицаБота(символы: string[], T: number): Promise<{ м: Матрица; ошибки: string[] }> {
  const свечи: Record<string, { t: number; c: number; qv: number }[]> = {};
  const ошибки: string[] = [];
  for (let i = 0; i < символы.length; i += 4) {
    await Promise.all(
      символы.slice(i, i + 4).map(async (с) => {
        try {
          const ряд = await повтор(() => получитьСвечи(с, "1h", ИСТОРИЯ_ЧАСОВ, T - 1, true));
          свечи[с] = ряд.filter((x) => x.время + ЧАС <= T).map((x) => ({ t: x.время, c: x.закрытие, qv: x.объём * x.закрытие }));
        } catch (e) {
          ошибки.push(`${с}: ${e instanceof Error ? e.message : e}`);
        }
      })
    );
  }
  return { м: матрицаИзСвечей(свечи), ошибки };
}

/** Demo: все пропущенные часы до T подряд — как бэктест. */
export function demoЧасы(с: СостояниеМоментума, м: Матрица, T: number, к: Конфиг): ЗаписьМоментума[] {
  const журнал: ЗаписьМоментума[] = [];
  const от = с.последний ? с.последний + ЧАС : T;
  for (let t = Math.max(от, T - 48 * ЧАС); t <= T; t += ЧАС) журнал.push(...часМоментума(с, t, м, к));
  return журнал;
}

function кШагу(x: number, шаг: number): number {
  if (!(шаг > 0)) return x;
  const n = Math.trunc(x / шаг + (x >= 0 ? 1e-9 : -1e-9));
  return Number((n * шаг).toFixed(Math.max(0, Math.ceil(-Math.log10(шаг)) + 2)));
}

const плечоСтоит = new Set<string>();

/**
 * Live-час: капитал частей подгоняется к реальному эквити (пропорционально), переоценка, перестройка части часа
 * (те же функции ядра), затем ордера на бирже: цель = сумма частей, факт = позиции счёта.
 */
export async function liveЧас(с: СостояниеМоментума, м: Матрица, T: number, к: Конфиг): Promise<{ журнал: ЗаписьМоментума[]; авария: string }> {
  const журнал: ЗаписьМоментума[] = [];
  if (T <= с.последний || с.остановлен) return { журнал, авария: с.остановлен };
  переоценить(с, ценыЧаса(м, T));
  const эквити = (await получитьБаланс("live")).эквити;
  const было = капитал(с);
  if (эквити > 0 && было > 0) for (const т of с.транши) т.капитал *= эквити / было;
  с.пик = Math.max(с.пик, капитал(с));
  if (капитал(с) < с.пик * (1 - к.моментум.стопПросадкаПроцент / 100)) {
    с.остановлен = `просадка ${(((с.пик - капитал(с)) / с.пик) * 100).toFixed(1)}% от пика`;
    for (let i = 0; i < с.транши.length; i += 1) перестроить(с, i, {}, к);
    журнал.push({ t: T, событие: "стоп_просадка", причина: с.остановлен });
  } else {
    const j = траншЧаса(T, к);
    if (j >= 0) {
      const w = весаМоментума(м, T, к);
      if (Object.keys(w).length) {
        перестроить(с, j, w, к);
        журнал.push({ t: T, событие: "ребаланс", транш: j, лонг: Object.keys(w).filter((x) => w[x] > 0).sort(), шорт: Object.keys(w).filter((x) => w[x] < 0).sort() });
      }
    }
  }
  с.последний = T;
  // Сверка с биржей: цель — сумма частей, факт — позиции счёта.
  const цель = позицииПортфеля(с);
  const снимок = await снимокСчёта("live", Object.keys(цель));
  const факт: Record<string, number> = {};
  for (const п of снимок.позиции) {
    const знак = /SHORT/i.test(п.сторона) ? -1 : п.колво < 0 ? -1 : 1;
    факт[п.символ] = (факт[п.символ] ?? 0) + знак * Math.abs(п.колво);
  }
  for (const символ of new Set([...Object.keys(цель), ...Object.keys(факт)])) {
    const нужно = (цель[символ] ?? 0) - (факт[символ] ?? 0);
    const цена = с.цены[символ] ?? 0;
    try {
      const спека = await спекаКонтракта(символ);
      const колво = кШагу(Math.abs(нужно), спека.шагКолва);
      if (!(колво > 0) || колво * цена < Math.max(спека.минUsdt, 2) || колво < спека.минКолво) continue;
      const { dual } = await снимокТорговли("live", символ);
      if (!плечоСтоит.has(символ)) {
        await поставитьПлечо("live", символ, к.моментум.плечоБиржи, dual ? "LONG" : "BOTH").catch(() => undefined);
        if (dual) await поставитьПлечо("live", символ, к.моментум.плечоБиржи, "SHORT").catch(() => undefined);
        плечоСтоит.add(символ);
      }
      const покупка = нужно > 0;
      if (!dual) {
        const сокращает = (факт[символ] ?? 0) !== 0 && Math.sign(нужно) !== Math.sign(факт[символ] ?? 0) && Math.abs(нужно) <= Math.abs(факт[символ] ?? 0);
        await выставитьОрдер("live", { symbol: символ, side: покупка ? "BUY" : "SELL", positionSide: "BOTH", type: "MARKET", quantity: колво, ...(сокращает ? { reduceOnly: "true" } : {}) });
      } else {
        // Хедж-режим: держим только одну сторону; сначала закрываем противоположную, потом добираем нужную.
        const f = факт[символ] ?? 0;
        const t_ = цель[символ] ?? 0;
        if (f > 0 && t_ < f) {
          const закрыть = кШагу(Math.min(f, f - Math.max(t_, 0)), спека.шагКолва);
          if (закрыть > 0) await выставитьОрдер("live", { symbol: символ, side: "SELL", positionSide: "LONG", type: "MARKET", quantity: закрыть });
        }
        if (f < 0 && t_ > f) {
          const закрыть = кШагу(Math.min(-f, Math.min(t_, 0) - f), спека.шагКолва);
          if (закрыть > 0) await выставитьОрдер("live", { symbol: символ, side: "BUY", positionSide: "SHORT", type: "MARKET", quantity: закрыть });
        }
        if (t_ > Math.max(f, 0)) {
          const открыть = кШагу(t_ - Math.max(f, 0), спека.шагКолва);
          if (открыть > 0) await выставитьОрдер("live", { symbol: символ, side: "BUY", positionSide: "LONG", type: "MARKET", quantity: открыть });
        }
        if (t_ < Math.min(f, 0)) {
          const открыть = кШагу(Math.min(f, 0) - t_, спека.шагКолва);
          if (открыть > 0) await выставитьОрдер("live", { symbol: символ, side: "SELL", positionSide: "SHORT", type: "MARKET", quantity: открыть });
        }
      }
      журнал.push({ t: T, событие: "ордер", символ, изменение: Number(нужно.toPrecision(6)), цена });
    } catch (e) {
      журнал.push({ t: T, событие: "ошибка_биржи", символ, ошибка: e instanceof Error ? e.message : String(e) });
    }
  }
  return { журнал, авария: с.остановлен };
}
