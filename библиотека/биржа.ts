import crypto from "crypto";
import fs from "fs";
import net from "net";
import path from "path";
import { закрывающийИзСырого, защитаИзСырого } from "./защита";
import { плотностиИзГлубины, type ПлотностьСтакана } from "./стакан";

export type { ПлотностьСтакана };

/** live — счёт BingX; demo — свой кошелёк (библиотека/демо-счёт), рынок у обоих реальный. */
export type Режим = "demo" | "live";

const REST_БАЗЫ = ["https://open-api.bingx.com", "https://open-api.bingx.pro"];
const WS_РЫНКА = "wss://open-api-swap.bingx.com/swap-market";

const ТАЙМФРЕЙМЫ = new Set(["1m", "5m", "15m", "1h", "4h"]);

export type Свеча = {
  время: number;
  открытие: number;
  максимум: number;
  минимум: number;
  закрытие: number;
  объём: number;
  сделки: number;
};

export type МонетаСкринера = {
  символ: string;
  цена: number;
  изменение24ч: number;
  изменениеАбс: number;
  оборотUsdt: number;
  объёмБазы: number;
  максимум24ч: number;
  минимум24ч: number;
  спредПкт: number;
  бид: number;
  аск: number;
  волатильность: number;
  сделки24ч: number;
  корреляцияBtc: number;
  фандинг: number;
  открытыйИнтерес: number;
  балл: number;
  иконка?: string;
};

type Тикер = {
  symbol?: string;
  lastPrice?: string;
  priceChangePercent?: string;
  priceChange?: string;
  quoteVolume?: string;
  volume?: string;
  highPrice?: string;
  lowPrice?: string;
  openPrice?: string;
  bidPrice?: string;
  askPrice?: string;
  count?: string | number;
};

function число(значение: unknown, запас = 0): number {
  const n = Number(значение);
  return Number.isFinite(n) ? n : запас;
}

function сетьИлиТаймаут(ошибка: unknown): boolean {
  if (ошибка instanceof TypeError) return true;
  if (ошибка instanceof DOMException && ошибка.name === "AbortError") return true;
  if (ошибка instanceof Error && (ошибка.name === "TimeoutError" || /fetch|network|timeout|ECONN|ENOTFOUND/i.test(ошибка.message))) {
    return true;
  }
  return false;
}

function параметрЗапроса(значение: unknown): string | null {
  if (значение === undefined || значение === null) return null;
  if (typeof значение === "boolean") return значение ? "true" : "false";
  if (typeof значение === "number") {
    if (!Number.isFinite(значение)) return null;
    const текст = значение.toFixed(16).replace(/\.?0+$/, "");
    return текст === "-0" ? "0" : текст;
  }
  if (typeof значение === "object") {
    try {
      return JSON.stringify(значение);
    } catch {
      return null;
    }
  }
  const текст = String(значение);
  return текст === "" ? null : текст;
}

function проверитьПараметры(параметры: Record<string, unknown>): void {
  const запрещено = /[&=?#\r\n]/;
  for (const [ключ, значение] of Object.entries(параметры)) {
    const текст = String(значение);
    if (запрещено.test(текст)) {
      throw new Error(`Параметр "${ключ}" содержит запрещённый символ`);
    }
  }
}

function jsonБиржи(текст: string): Record<string, unknown> {
  const безопасный = текст.replace(
    /"(orderId|orderID|order_id|cancelOrderId|newOrderId|newOrderID|i)"\s*:\s*(\d{15,})/gi,
    (_всё, ключ: string, id: string) => `"${ключ}":"${id}"`
  );
  return JSON.parse(безопасный) as Record<string, unknown>;
}

export function адресПотока(): string {
  return WS_РЫНКА;
}

export function нормализоватьРежим(значение: string | null | undefined): Режим {
  return значение === "live" ? "live" : "demo";
}

export function нормализоватьТаймфрейм(значение: string | null | undefined): string {
  return ТАЙМФРЕЙМЫ.has(значение ?? "") ? (значение as string) : "5m";
}

/** Общий кулдаун после BingX 100410 — иначе параллельные ретраи добивают лимит. */
let блокRestДо = 0;

function отметитьЛимитЧастоты(сообщение: string) {
  const метка = сообщение.match(/(\d{13})/);
  const изСообщения = метка ? Number(метка[1]) : 0;
  const сейчас = Date.now();
  // 109429 держит метод до 8 минут; метке верим, если она в ближайшие 15.
  const до =
    изСообщения > сейчас && изСообщения < сейчас + 15 * 60_000 ? изСообщения + 400 : сейчас + 45_000;
  блокRestДо = Math.max(блокRestДо, до);
}

async function ждатьЛимитЧастоты(попытка: number) {
  const осталось = блокRestДо - Date.now();
  if (осталось <= 0) return;
  if (попытка < 1 && осталось <= 12_000) {
    await new Promise((r) => setTimeout(r, осталось + 200));
    return;
  }
  throw new Error(`BingX 100410: лимит частоты, пауза ${Math.ceil(осталось / 1000)}с`);
}

export function restЗаблокирован(): boolean {
  return Date.now() < блокRestДо;
}

export function секундПаузыRest(): number {
  return Math.max(0, Math.ceil((блокRestДо - Date.now()) / 1000));
}

/**
 * Лимиты BingX считаются на каждый метод отдельно и на IP жёсткие: ордер/отмена 3/с, почти всё остальное 2/с.
 * Запросы к одному методу идут по очереди с интервалом — вместо бана 100410 короткое ожидание.
 */
const ИНТЕРВАЛ_МЕТОДА_МС: Record<string, number> = {
  "POST /openApi/swap/v2/trade/order": 340,
  "DELETE /openApi/swap/v2/trade/order": 340,
};
const ИНТЕРВАЛ_ПО_УМОЛЧАНИЮ_МС = 520;
/** Все подписанные запросы с IP вместе — не чаще ~6 в секунду (пачка при загрузке вкладки ловила 100410). */
const ОБЩИЙ_ИНТЕРВАЛ_МС = 170;
const МАКС_ОЖИДАНИЕ_МС = 6_000;
const следующийСлот = new Map<string, number>();
let общийСлот = 0;
/** Ордера и отмены идут первыми: фон (история, снимки) ждёт, торговля — нет. */
const ТОРГОВЫЕ_ПУТИ = /\/trade\/(order|amend|cancelReplace|allOpenOrders|leverage)$/;

async function занятьСлот(режим: Режим, метод: string, путь: string) {
  const метка = `${метод} ${путь}`;
  const ключ = `${режим}|${метка}`;
  const интервал = ИНТЕРВАЛ_МЕТОДА_МС[метка] ?? ИНТЕРВАЛ_ПО_УМОЛЧАНИЮ_МС;
  const торговый = метод !== "GET" && ТОРГОВЫЕ_ПУТИ.test(путь);
  const сейчас = Date.now();
  const слотМетода = Math.max(сейчас, следующийСлот.get(ключ) ?? 0);
  const слот = торговый ? слотМетода : Math.max(слотМетода, общийСлот);
  if (слот - сейчас > МАКС_ОЖИДАНИЕ_МС) {
    throw new Error(`BingX: очередь к ${путь} переполнена, повторите через пару секунд`);
  }
  следующийСлот.set(ключ, слот + интервал);
  общийСлот = Math.max(общийСлот, слот) + ОБЩИЙ_ИНТЕРВАЛ_МС;
  if (слот > сейчас) await new Promise((r) => setTimeout(r, слот - сейчас));
}

export async function запросБиржи(
  режим: Режим,
  метод: "GET" | "POST" | "PUT" | "DELETE",
  путь: string,
  параметры: Record<string, unknown> = {},
  попытка = 0
): Promise<unknown> {
  if (режим !== "live") throw new Error("demo-счёт ведётся локально — подписанных запросов к бирже нет");
  await ждатьЛимитЧастоты(попытка);
  await занятьСлот(режим, метод, путь);

  const ключ = process.env.BINGX_API_KEY ?? "";
  const секрет = process.env.BINGX_API_SECRET ?? "";
  if (!ключ || !секрет) {
    throw new Error("Нет BINGX_API_KEY или BINGX_API_SECRET");
  }

  const все = Object.fromEntries(
    Object.entries({ ...параметры, timestamp: Date.now() }).flatMap(([ключ, значение]) => {
      const текст = параметрЗапроса(значение);
      return текст == null ? [] : [[ключ, текст]];
    })
  );
  проверитьПараметры(все);
  const строка = Object.keys(все)
    .sort()
    .map((к) => `${к}=${все[к]}`)
    .join("&");
  const подпись = crypto.createHmac("sha256", секрет).update(строка).digest("hex");
  const подписано = `${строка}&signature=${подпись}`;

  const базы = REST_БАЗЫ;

  let последняяОшибка: unknown;
  for (const база of базы) {
    try {
      const url = метод === "GET" || метод === "DELETE" ? `${база}${путь}?${подписано}` : `${база}${путь}`;
      const ответ = await fetch(url, {
        method: метод,
        headers: {
          "X-BX-APIKEY": ключ,
          "X-SOURCE-KEY": "BX-AI-SKILL",
          ...(метод === "POST" || метод === "PUT" ? { "Content-Type": "application/x-www-form-urlencoded" } : {}),
        },
        body: метод === "POST" || метод === "PUT" ? подписано : undefined,
        cache: "no-store",
        signal: AbortSignal.timeout(12000),
      });
      const текст = (await ответ.text()).trim();
      if (!текст) {
        if (ответ.ok) return { code: 0 };
        throw new Error(`HTTP ${ответ.status}: пустой ответ`);
      }
      let json: Record<string, unknown>;
      try {
        json = jsonБиржи(текст);
      } catch {
        throw new Error(`HTTP ${ответ.status}: биржа вернула не JSON: ${текст.slice(0, 180)}`);
      }
      if (json.listenKey) return json;
      if (typeof json.code === "number" && json.code !== 0) {
        const сообщение = String(json.msg ?? "ошибка");
        if (json.code === 100410 || json.code === 109429) {
          отметитьЛимитЧастоты(сообщение);
          if (json.code === 100410 && попытка < 1 && !/positionHistory|allFillOrders|income/i.test(путь)) {
            await ждатьЛимитЧастоты(попытка);
            return запросБиржи(режим, метод, путь, параметры, попытка + 1);
          }
          throw new Error(`BingX ${json.code}: лимит частоты, пауза ${Math.ceil(Math.max(0, блокRestДо - Date.now()) / 1000)}с`);
        }
        throw new Error(`BingX ${json.code}: ${сообщение}`);
      }
      if (!ответ.ok) {
        throw new Error(`HTTP ${ответ.status}: ${текст.slice(0, 180)}`);
      }
      return json.data ?? json;
    } catch (ошибка) {
      последняяОшибка = ошибка;
      const текст = ошибка instanceof Error ? ошибка.message : "";
      // Код BingX (109400 и др.) — это отказ API, не сеть: второй хост считает ту же ошибку и через 20 штук даёт 109429.
      if (/BingX \d+/.test(текст) || !сетьИлиТаймаут(ошибка)) throw ошибка;
      if (база === базы[базы.length - 1]) throw ошибка;
    }
  }
  throw последняяОшибка instanceof Error ? последняяОшибка : new Error("Нет ответа биржи");
}

export function разобратьСвечу(сырая: unknown): Свеча | null {
  if (Array.isArray(сырая)) {
    const время = число(сырая[0]);
    if (!время) return null;
    return {
      время,
      открытие: число(сырая[1]),
      максимум: число(сырая[2]),
      минимум: число(сырая[3]),
      закрытие: число(сырая[4]),
      объём: число(сырая[5]),
      сделки: число(сырая[8]),
    };
  }
  if (!сырая || typeof сырая !== "object") return null;
  const о = сырая as Record<string, unknown>;
  const время = число(о.time ?? о.openTime ?? о.t);
  if (!время) return null;
  return {
    время,
    открытие: число(о.open ?? о.o),
    максимум: число(о.high ?? о.h),
    минимум: число(о.low ?? о.l),
    закрытие: число(о.close ?? о.c),
    объём: число(о.volume ?? о.v),
    сделки: число(о.count ?? о.n ?? о.trades ?? о.tradeCount),
  };
}

export function разобратьСвечи(данные: unknown): Свеча[] {
  const список = Array.isArray(данные) ? данные : [];
  const свечи = список.map(разобратьСвечу).filter((с): с is Свеча => Boolean(с));
  свечи.sort((а, б) => а.время - б.время);
  const уникальные: Свеча[] = [];
  for (const свеча of свечи) {
    const последняя = уникальные[уникальные.length - 1];
    if (последняя && последняя.время === свеча.время) уникальные[уникальные.length - 1] = свеча;
    else уникальные.push(свеча);
  }
  return уникальные;
}

async function запросПубличный(путь: string, параметры: Record<string, unknown> = {}): Promise<unknown> {
  проверитьПараметры(параметры);
  const строка = Object.keys(параметры)
    .sort()
    .map((к) => `${к}=${параметры[к]}`)
    .join("&");
  let последняяОшибка: unknown;
  for (const база of REST_БАЗЫ) {
    try {
      const url = `${база}${путь}${строка ? `?${строка}` : ""}`;
      const ответ = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(12000) });
      const текст = await ответ.text();
      let json: Record<string, unknown>;
      try {
        json = JSON.parse(текст) as Record<string, unknown>;
      } catch {
        throw new Error(`Биржа вернула не JSON: ${текст.slice(0, 180)}`);
      }
      if (typeof json.code === "number" && json.code !== 0) {
        throw new Error(`BingX ${json.code}: ${String(json.msg ?? "ошибка")}`);
      }
      if (!ответ.ok) throw new Error(`HTTP ${ответ.status}`);
      return json.data ?? json;
    } catch (ошибка) {
      последняяОшибка = ошибка;
      if (!сетьИлиТаймаут(ошибка) && база !== REST_БАЗЫ[REST_БАЗЫ.length - 1]) continue;
      if (!сетьИлиТаймаут(ошибка) || база === REST_БАЗЫ[REST_БАЗЫ.length - 1]) throw ошибка;
    }
  }
  throw последняяОшибка instanceof Error ? последняяОшибка : new Error("Нет ответа биржи");
}

function нормализовать(ряд: number[], значение: number): number {
  const мин = Math.min(...ряд);
  const макс = Math.max(...ряд);
  if (!Number.isFinite(мин) || !Number.isFinite(макс) || макс === мин) return 0.5;
  return (значение - мин) / (макс - мин);
}

function пирсон(xs: number[], ys: number[]): number {
  const n = Math.min(xs.length, ys.length);
  if (n < 12) return 0;
  let sx = 0;
  let sy = 0;
  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (let i = 0; i < n; i += 1) {
    const x = xs[i];
    const y = ys[i];
    sx += x;
    sy += y;
    sxx += x * x;
    syy += y * y;
    sxy += x * y;
  }
  const знам = Math.sqrt((sxx - (sx * sx) / n) * (syy - (sy * sy) / n));
  if (!(знам > 0)) return 0;
  const r = (sxy - (sx * sy) / n) / знам;
  if (!Number.isFinite(r)) return 0;
  return Number(Math.max(-1, Math.min(1, r)).toFixed(3));
}

function корреляцияПоСвечам(монета: Свеча[], btc: Свеча[]): number {
  const бакет = 15 * 60 * 1000;
  const какМс = (время: number) => (время < 10_000_000_000 ? время * 1000 : время);
  const ряд = (свечи: Свеча[]) => {
    const карта = new Map<number, number>();
    for (const с of свечи) {
      if (с.закрытие > 0) карта.set(Math.floor(какМс(с.время) / бакет), с.закрытие);
    }
    return карта;
  };
  const рядМонеты = ряд(монета);
  const рядBtc = ряд(btc);
  const времена = [...рядМонеты.keys()].filter((т) => рядBtc.has(т)).sort((а, б) => а - б);
  const dx: number[] = [];
  const dy: number[] = [];
  for (let i = 1; i < времена.length; i += 1) {
    const pm = рядМонеты.get(времена[i - 1]) ?? 0;
    const cm = рядМонеты.get(времена[i]) ?? 0;
    const pb = рядBtc.get(времена[i - 1]) ?? 0;
    const cb = рядBtc.get(времена[i]) ?? 0;
    if (pm > 0 && cm > 0 && pb > 0 && cb > 0) {
      dx.push(Math.log(cm / pm));
      dy.push(Math.log(cb / pb));
    }
  }
  return пирсон(dx, dy);
}

function корреляцияСBtc(изменениеМонеты: number, изменениеBtc: number): number {
  const а = изменениеМонеты;
  const б = изменениеBtc;
  if (!Number.isFinite(а) || !Number.isFinite(б)) return 0;
  if (Math.abs(б) < 0.05) return 0;
  const знак = Math.sign(а) * Math.sign(б) || 0;
  const схожесть = Math.min(Math.abs(а), Math.abs(б)) / Math.max(Math.abs(а), Math.abs(б), 0.08);
  return Number((знак * схожесть).toFixed(3));
}

let занятоСвечей = 0;
const очередьСвечейЖдут: Array<() => void> = [];
const кэшСвечей = new Map<string, { время: number; свечи: Свеча[] }>();

async function сОграничениемСвечей<T>(работа: () => Promise<T>): Promise<T> {
  if (занятоСвечей >= 3) {
    await new Promise<void>((resolve) => очередьСвечейЖдут.push(resolve));
  }
  занятоСвечей += 1;
  try {
    return await работа();
  } finally {
    занятоСвечей -= 1;
    очередьСвечейЖдут.shift()?.();
  }
}

export async function получитьСвечи(
  символ: string,
  таймфрейм: string,
  лимит = 500,
  до?: number,
  внеОчереди = false
): Promise<Свеча[]> {
  const интервал = нормализоватьТаймфрейм(таймфрейм);
  const размер = Math.min(Math.max(лимит, 1), 1440);
  const ключ = `${символ}:${интервал}:${до ?? 0}:${размер}`;
  const кэш = кэшСвечей.get(ключ);
  if (кэш && Date.now() - кэш.время < 20_000) return кэш.свечи;
  const работа = async () => {
    const параметры: Record<string, unknown> = {
      symbol: символ,
      interval: интервал,
      limit: размер,
    };
    if (до) параметры.endTime = до;
    try {
      const данные = await запросПубличный("/openApi/swap/v3/quote/klines", параметры);
      const свечи = разобратьСвечи(данные);
      кэшСвечей.set(ключ, { время: Date.now(), свечи });
      return свечи;
    } catch (ошибка) {
      console.warn("[свечи] публичный запрос не прошёл, пробую подписанный", ошибка instanceof Error ? ошибка.message : ошибка);
      const данные = await запросБиржи("live", "GET", "/openApi/swap/v3/quote/klines", параметры);
      const свечи = разобратьСвечи(данные);
      кэшСвечей.set(ключ, { время: Date.now(), свечи });
      return свечи;
    }
  };
  return внеОчереди ? работа() : сОграничениемСвечей(работа);
}

const кэшБаланса = new Map<Режим, { время: number; данные: unknown }>();

export async function получитьБаланс(режим: Режим) {
  // Несколько вкладок и автовход спрашивают баланс почти одновременно — один запрос на 3 секунды.
  const кэш = кэшБаланса.get(режим);
  const данные =
    кэш && Date.now() - кэш.время < 3_000
      ? кэш.данные
      : await запросБиржи(режим, "GET", "/openApi/swap/v3/user/balance").then((д) => {
          кэшБаланса.set(режим, { время: Date.now(), данные: д });
          return д;
        });
  const список = Array.isArray(данные) ? данные : данные ? [данные] : [];
  const usdt =
    список.find((строка) => String((строка as { asset?: string }).asset ?? "").toUpperCase() === "USDT") ??
    список[0] ??
    {};
  const строка = usdt as Record<string, unknown>;
  return {
    режим,
    актив: "USDT",
    баланс: число(строка.balance ?? строка.walletBalance),
    эквити: число(строка.equity ?? строка.balance),
    доступно: число(строка.availableMargin ?? строка.availableBalance ?? строка.balance),
    вДеле: число(строка.usedMargin),
    нереализовано: число(строка.unrealizedProfit),
    реализовано: число(строка.realisedProfit ?? строка.realizedProfit),
  };
}

export function пингБиржи(): Promise<number> {
  const хост = new URL(REST_БАЗЫ[0]).hostname;
  return new Promise((resolve, reject) => {
    const старт = performance.now();
    const сокет = net.connect({ host: хост, port: 443, timeout: 4000 }, () => {
      const мс = Math.max(1, Math.round(performance.now() - старт));
      сокет.end();
      resolve(мс);
    });
    сокет.on("timeout", () => {
      сокет.destroy();
      reject(new Error("таймаут"));
    });
    сокет.on("error", reject);
  });
}

let занятоСтакана = 0;
const очередьСтакана: Array<() => void> = [];
const кэшПлотностей = new Map<string, { время: number; плотности: ПлотностьСтакана[] }>();

async function сОграничениемСтакана<T>(работа: () => Promise<T>): Promise<T> {
  if (занятоСтакана >= 3) {
    await new Promise<void>((resolve) => очередьСтакана.push(resolve));
  }
  занятоСтакана += 1;
  try {
    return await работа();
  } finally {
    занятоСтакана -= 1;
    очередьСтакана.shift()?.();
  }
}

export async function получитьПлотностиСтакана(символ: string, лимит = 12): Promise<ПлотностьСтакана[]> {
  const символБиржи = символ.toUpperCase();
  const ключ = символБиржи;
  const сейчас = Date.now();
  const кэш = кэшПлотностей.get(ключ);
  if (кэш && сейчас - кэш.время < 1600) return кэш.плотности.slice(0, лимит);

  return сОграничениемСтакана(async () => {
    const повтор = кэшПлотностей.get(ключ);
    if (повтор && Date.now() - повтор.время < 1600) return повтор.плотности.slice(0, лимит);

    const данные = (await запросПубличный("/openApi/swap/v2/quote/depth", { symbol: символБиржи, limit: 50 })) as Record<
      string,
      unknown
    >;
    const выбранные = плотностиИзГлубины(данные.bids ?? данные.Bids, данные.asks ?? данные.Asks, лимит);
    кэшПлотностей.set(ключ, { время: Date.now(), плотности: выбранные });
    return выбранные.slice(0, лимит);
  });
}

/** listenKey живёт 60 минут; одна на режим для всех вкладок, продлеваем PUT. */
const ключиПотока = new Map<Режим, { listenKey: string; продлён: number }>();
const КЛЮЧ_ЖИВЁТ_МС = 50 * 60_000;

export async function получитьКлючПотока(режим: Режим): Promise<{ listenKey: string; ws: string }> {
  const кэш = ключиПотока.get(режим);
  if (кэш && Date.now() - кэш.продлён < КЛЮЧ_ЖИВЁТ_МС) {
    return { listenKey: кэш.listenKey, ws: `${адресПотока()}?listenKey=${кэш.listenKey}` };
  }
  const данные = (await запросБиржи(режим, "POST", "/openApi/user/auth/userDataStream")) as Record<string, unknown>;
  const listenKey = String(данные.listenKey ?? (данные.data as { listenKey?: string } | undefined)?.listenKey ?? "");
  if (!listenKey) throw new Error("Биржа не выдала listenKey");
  ключиПотока.set(режим, { listenKey, продлён: Date.now() });
  return { listenKey, ws: `${адресПотока()}?listenKey=${listenKey}` };
}

export async function продлитьКлючПотока(режим: Режим, listenKey: string): Promise<void> {
  const кэш = ключиПотока.get(режим);
  // Другая вкладка уже продлила этот ключ — второй PUT не нужен.
  if (кэш?.listenKey === listenKey && Date.now() - кэш.продлён < 10 * 60_000) return;
  try {
    await запросБиржи(режим, "PUT", "/openApi/user/auth/userDataStream", { listenKey });
    ключиПотока.set(режим, { listenKey, продлён: Date.now() });
  } catch (ошибка) {
    if (кэш?.listenKey === listenKey && !/100410/.test(ошибка instanceof Error ? ошибка.message : "")) ключиПотока.delete(режим);
    throw ошибка;
  }
}

export type ОрдерБиржи = {
  id: string;
  символ: string;
  сторона: "BUY" | "SELL";
  позиция: string;
  тип: string;
  цена: number;
  стоп: number;
  /** Тейк, прикреплённый к лимитке. */
  tp: number;
  /** Стоп, прикреплённый к лимитке. */
  sl: number;
  колво: number;
  статус: string;
  /** reduceOnly / closePosition — ордер закрывает позицию (лимитка-тейк), а не открывает. */
  закрытие?: boolean;
};

export type ПозицияБиржи = {
  символ: string;
  сторона: string;
  колво: number;
  средняя: number;
  pnl: number;
  плечо: number;
  ликвидация: number;
  /** Тейк и стоп, которые биржа держит на самой позиции. */
  tp?: number;
  sl?: number;
};

export type СделкаИстории = {
  id: string;
  время: number;
  символ: string;
  сторона: string;
  колво: number;
  вход: number;
  выход: number;
  pnl: number;
  комиссия: number;
};

export type СпекаКонтракта = {
  шагЦены: number;
  шагКолва: number;
  точностьЦены: number;
  точностьКолва: number;
  минКолво: number;
  минUsdt: number;
};

function какИд(значение: unknown): string {
  if (значение == null) return "";
  return String(значение);
}

function разобратьОрдер(сырой: Record<string, unknown>): ОрдерБиржи | null {
  const id = какИд(сырой.orderID ?? сырой.orderId ?? сырой.i);
  const символ = String(сырой.symbol ?? сырой.s ?? "");
  if (!id || !символ) return null;
  return {
    id,
    символ,
    сторона: String(сырой.side ?? сырой.S ?? "BUY").toUpperCase() === "SELL" ? "SELL" : "BUY",
    позиция: String(сырой.positionSide ?? сырой.ps ?? "BOTH"),
    тип: String(сырой.type ?? сырой.o ?? "LIMIT"),
    цена: число(сырой.price ?? сырой.p),
    стоп: число(сырой.stopPrice ?? сырой.sp),
    ...защитаИзСырого(сырой),
    колво: число(сырой.origQty ?? сырой.q ?? сырой.quantity),
    статус: String(сырой.status ?? сырой.X ?? "NEW"),
    ...(закрывающийИзСырого(сырой) ? { закрытие: true } : {}),
  };
}

function колвоПозиции(сырой: Record<string, unknown>): number {
  for (const ключ of ["positionAmt", "pa", "availableAmt", "availableVolume", "positionVolume", "availablePos"]) {
    const значение = число(сырой[ключ]);
    if (значение) return значение;
  }
  return 0;
}

function разобратьПозицию(сырой: Record<string, unknown>): ПозицияБиржи | null {
  const символ = String(сырой.symbol ?? сырой.s ?? "");
  const колво = колвоПозиции(сырой);
  if (!символ || !колво) return null;
  return {
    символ,
    сторона: String(сырой.positionSide ?? сырой.ps ?? (колво < 0 ? "SHORT" : "LONG")),
    колво,
    средняя: число(сырой.avgPrice ?? сырой.entryPrice ?? сырой.ep ?? сырой.avg),
    pnl: число(сырой.unrealizedProfit ?? сырой.unRealizedProfit ?? сырой.unrealisedProfit ?? сырой.unrealizedPnl ?? сырой.up),
    плечо: число(сырой.leverage, 1),
    ликвидация: число(сырой.liquidationPrice ?? сырой.liqPrice),
    ...защитаИзСырого(сырой),
  };
}

export function округлитьШаг(значение: number, шаг: number, вниз = true): number {
  if (!(шаг > 0) || !Number.isFinite(значение)) return значение;
  const n = вниз ? Math.floor(значение / шаг + 1e-12) : Math.round(значение / шаг);
  const готово = n * шаг;
  const точность = Math.max(0, Math.round(-Math.log10(шаг)));
  return Number(готово.toFixed(Math.min(12, точность)));
}

type СнимокТорговлиДанные = {
  ордера: ОрдерБиржи[];
  позиции: ПозицияБиржи[];
  плечо: number;
  dual: boolean;
  спека: СпекаКонтракта;
};

const кэшСнимкаТорговли = new Map<string, { время: number; данные: СнимокТорговлиДанные }>();
const кэшМетаТорговли = new Map<string, { время: number; плечо: number; dual: boolean; спека: СпекаКонтракта }>();
const кэшСнимкаСчёта = new Map<string, { время: number; данные: { ордера: ОрдерБиржи[]; позиции: ПозицияБиржи[] } }>();

const СПЕКА_ЗАПАС: СпекаКонтракта = {
  шагЦены: 0.000001,
  шагКолва: 1,
  точностьЦены: 6,
  точностьКолва: 0,
  минКолво: 0,
  минUsdt: 0,
};

function спекаИзКонтрактов(контрактыСырые: unknown, символ: string): СпекаКонтракта {
  const контракт = списокИз(контрактыСырые).find((к) => String(к.symbol) === символ) ?? списокИз(контрактыСырые)[0] ?? {};
  return {
    шагЦены: число(контракт.tickSize, 0) || 10 ** -Math.max(0, число(контракт.pricePrecision, 4)),
    шагКолва: число(контракт.size, 0) || 10 ** -Math.max(0, число(контракт.quantityPrecision, 4)),
    точностьЦены: число(контракт.pricePrecision, 4),
    точностьКолва: число(контракт.quantityPrecision, 4),
    минКолво: число(контракт.tradeMinQuantity, 0),
    минUsdt: число(контракт.tradeMinUSDT, 0),
  };
}

const кэшСпеки = new Map<string, { время: number; спека: СпекаКонтракта }>();

/** Шаги цены и количества реального контракта — по ним считает и demo-кошелёк. */
export async function спекаКонтракта(символ: string): Promise<СпекаКонтракта> {
  const кэш = кэшСпеки.get(символ);
  if (кэш && Date.now() - кэш.время < 10 * 60_000) return кэш.спека;
  try {
    const спека = спекаИзКонтрактов(await запросПубличный("/openApi/swap/v2/quote/contracts", { symbol: символ }), символ);
    кэшСпеки.set(символ, { время: Date.now(), спека });
    return спека;
  } catch (ошибка) {
    if (кэш) return кэш.спека;
    throw ошибка;
  }
}

async function метаТорговли(режим: Режим, символ: string) {
  const ключ = `${режим}:${символ}`;
  const кэш = кэшМетаТорговли.get(ключ);
  if (кэш && Date.now() - кэш.время < 5 * 60_000) return кэш;
  if (restЗаблокирован() && кэш) return кэш;

  const [плечоРез, dualРез, контрактыРез] = await Promise.allSettled([
    запросБиржи(режим, "GET", "/openApi/swap/v2/trade/leverage", { symbol: символ }),
    запросБиржи(режим, "GET", "/openApi/swap/v1/positionSide/dual"),
    запросПубличный("/openApi/swap/v2/quote/contracts", { symbol: символ }),
  ]);
  const плечоСырое = плечоРез.status === "fulfilled" ? плечоРез.value : {};
  const dualСырой = dualРез.status === "fulfilled" ? dualРез.value : {};
  const контрактыСырые = контрактыРез.status === "fulfilled" ? контрактыРез.value : [];
  const плечоОбъект = (Array.isArray(плечоСырое) ? плечоСырое[0] : плечоСырое) as Record<string, unknown>;
  const dualОбъект = (dualСырой ?? {}) as Record<string, unknown>;
  const dual = dualОбъект.dualSidePosition === true || dualОбъект.dualSidePosition === "true";
  const спека = спекаИзКонтрактов(контрактыСырые, символ);
  const готово = {
    время: Date.now(),
    плечо: число(плечоОбъект.longLeverage ?? плечоОбъект.leverage, кэш?.плечо ?? 10) || 10,
    dual: dualРез.status === "fulfilled" ? dual : (кэш?.dual ?? true),
    спека: контрактыРез.status === "fulfilled" ? спека : (кэш?.спека ?? СПЕКА_ЗАПАС),
  };
  кэшМетаТорговли.set(ключ, готово);
  return готово;
}

export async function снимокТорговли(режим: Режим, символ: string): Promise<СнимокТорговлиДанные> {
  const ключ = `${режим}:${символ}`;
  const кэш = кэшСнимкаТорговли.get(ключ);
  if (кэш && Date.now() - кэш.время < 2_500) return кэш.данные;
  // При 100410 отдаём свежий кэш, не долбим REST снова.
  if (restЗаблокирован() && кэш && Date.now() - кэш.время < 90_000) return кэш.данные;

  const [ордераРез, позицииРез] = await Promise.allSettled([
    запросБиржи(режим, "GET", "/openApi/swap/v2/trade/openOrders", { symbol: символ }),
    запросБиржи(режим, "GET", "/openApi/swap/v2/user/positions", { symbol: символ }),
  ]);
  if (ордераРез.status === "rejected" && позицииРез.status === "rejected") {
    if (кэш) return кэш.данные;
    throw ордераРез.reason instanceof Error ? ордераРез.reason : new Error("Нет снимка");
  }
  const ордера = списокИз(ордераРез.status === "fulfilled" ? ордераРез.value : [])
    .map((о) => разобратьОрдер(о))
    .filter((о): о is ОрдерБиржи => Boolean(о && о.символ === символ));
  const позиции = списокИз(позицииРез.status === "fulfilled" ? позицииРез.value : [])
    .map((п) => разобратьПозицию(п))
    .filter((п): п is ПозицияБиржи => Boolean(п && п.символ === символ));
  const мета = await метаТорговли(режим, символ).catch(() => кэшМетаТорговли.get(ключ) ?? {
    время: 0,
    плечо: кэш?.данные.плечо ?? 10,
    dual: кэш?.данные.dual ?? true,
    спека: кэш?.данные.спека ?? СПЕКА_ЗАПАС,
  });
  const данные: СнимокТорговлиДанные = {
    ордера: ордераРез.status === "fulfilled" ? ордера : (кэш?.данные.ордера ?? ордера),
    позиции: позицииРез.status === "fulfilled" ? позиции : (кэш?.данные.позиции ?? позиции),
    плечо: мета.плечо,
    dual: мета.dual,
    спека: мета.спека,
  };
  кэшСнимкаТорговли.set(ключ, { время: Date.now(), данные });
  return данные;
}

function живойОрдер(статус: string): boolean {
  const с = статус.toUpperCase();
  return с === "" || с === "NEW" || с === "PENDING" || с === "PARTIALLY_FILLED" || с === "LIVE" || с === "UNTRIGGERED" || с === "NOT_TRIGGERED";
}

async function позицииПоСимволам(режим: Режим, символы: string[]): Promise<{ ок: boolean; позиции: ПозицияБиржи[] }> {
  const уникальные = [...new Set(символы.filter(Boolean))];
  if (!уникальные.length) return { ок: false, позиции: [] };
  const ответы = await Promise.all(
    уникальные.map((символ) =>
      запросБиржи(режим, "GET", "/openApi/swap/v2/user/positions", { symbol: символ })
        .then((данные) => ({ ок: true as const, данные }))
        .catch((ошибка) => {
          console.warn(`[счёт] позиция ${символ}:`, ошибка instanceof Error ? ошибка.message : ошибка);
          return { ок: false as const, данные: [] };
        })
    )
  );
  const позиции: ПозицияБиржи[] = [];
  let ок = false;
  for (const ответ of ответы) {
    if (!ответ.ок) continue;
    ок = true;
    for (const п of списокИз(ответ.данные).map(разобратьПозицию)) {
      if (п) позиции.push(п);
    }
  }
  return { ок, позиции };
}

export async function снимокСчёта(режим: Режим, запасныеСимволы: string[] = []) {
  const ключКэша = `${режим}:счёт`;
  const кэш = кэшСнимкаСчёта.get(ключКэша);
  if (кэш && Date.now() - кэш.время < 2_000) return кэш.данные;
  if (restЗаблокирован() && кэш && Date.now() - кэш.время < 90_000) return кэш.данные;

  const [ордераРез, позицииРез] = await Promise.allSettled([
    запросБиржи(режим, "GET", "/openApi/swap/v2/trade/openOrders"),
    запросБиржи(режим, "GET", "/openApi/swap/v2/user/positions"),
  ]);
  const ордераСырые = ордераРез.status === "fulfilled" ? ордераРез.value : [];
  if (ордераРез.status === "rejected") {
    /* listenKey подхватит; без спама */
  }
  let позиции: ПозицияБиржи[] = [];
  let позицииОк = false;
  if (позицииРез.status === "fulfilled") {
    позицииОк = true;
    позиции = списокИз(позицииРез.value)
      .map((п) => разобратьПозицию(п))
      .filter((п): п is ПозицияБиржи => Boolean(п));
  } else {
    /* listenKey подхватит */
  }
  if (!позицииОк || (!позиции.length && запасныеСимволы.length)) {
    if (!restЗаблокирован()) {
      const запас = await позицииПоСимволам(режим, запасныеСимволы);
      if (!позицииОк) {
        if (!запас.ок) {
          if (кэш) return кэш.данные;
          throw new Error("Нет снимка позиций с биржи");
        }
        позиции = запас.позиции;
        позицииОк = true;
      } else if (запас.ок) {
        позиции = запас.позиции;
      }
    } else if (кэш) {
      return кэш.данные;
    }
  }
  const ордера = списокИз(ордераСырые)
    .map((о) => разобратьОрдер(о))
    .filter((о): о is ОрдерБиржи => Boolean(о && живойОрдер(о.статус)));
  const данные = {
    ордера: ордераРез.status === "fulfilled" ? ордера : (кэш?.данные.ордера ?? ордера),
    позиции: позицииОк ? позиции : (кэш?.данные.позиции ?? позиции),
  };
  кэшСнимкаСчёта.set(ключКэша, { время: Date.now(), данные });
  return данные;
}

export async function выставитьОрдер(режим: Режим, параметры: Record<string, unknown>) {
  const данные = await запросБиржи(режим, "POST", "/openApi/swap/v2/trade/order", параметры).finally(() =>
    сброситьКэшСчёта(режим, String(параметры.symbol ?? "") || undefined)
  );
  const объект = (данные ?? {}) as Record<string, unknown>;
  const ордер = (объект.order && typeof объект.order === "object" ? объект.order : объект) as Record<string, unknown>;
  return разобратьОрдер(ордер) ?? { id: какИд(ордер.orderId ?? ордер.orderID ?? объект.orderId), сырой: объект };
}

/** После любой правки ордеров снимок счёта должен идти с биржи, а не из кэша. */
export function сброситьКэшСчёта(режим: Режим, символ?: string) {
  if (символ) кэшСнимкаТорговли.delete(`${режим}:${символ}`);
  else for (const ключ of [...кэшСнимкаТорговли.keys()]) if (ключ.startsWith(`${режим}:`)) кэшСнимкаТорговли.delete(ключ);
  кэшСнимкаСчёта.delete(`${режим}:счёт`);
}

/** Ордера уже нет на бирже (исполнен, отменён, не найден) — для отмены это успех. */
const ОРДЕРА_УЖЕ_НЕТ = /109421|80016|80018|109414|110404|110405|not exist|does not exist|no such order|order.*(filled|canceled|cancelled|closed)|already/i;

export async function отменитьОрдер(режим: Режим, символ: string, orderId: string): Promise<{ уже: boolean }> {
  if (!orderId) throw new Error("Нет id ордера");
  try {
    await запросБиржи(режим, "DELETE", "/openApi/swap/v2/trade/order", { symbol: символ, orderId });
    return { уже: false };
  } catch (ошибка) {
    const текст = ошибка instanceof Error ? ошибка.message : "";
    if (ОРДЕРА_УЖЕ_НЕТ.test(текст)) return { уже: true };
    throw ошибка;
  } finally {
    сброситьКэшСчёта(режим, символ);
  }
}

export async function отменитьВсеОрдера(режим: Режим, символ: string) {
  try {
    const данные = (await запросБиржи(режим, "DELETE", "/openApi/swap/v2/trade/allOpenOrders", { symbol: символ })) as Record<string, unknown>;
    const неСнятые = (Array.isArray(данные?.failed) ? данные.failed : []) as Record<string, unknown>[];
    const ошибки = неСнятые.filter((о) => !ОРДЕРА_УЖЕ_НЕТ.test(String(о.errorMessage ?? о.msg ?? "")));
    if (ошибки.length) {
      throw new Error(`не сняты ${ошибки.length} ордер(а): ${String(ошибки[0].errorMessage ?? ошибки[0].msg ?? "ошибка биржи")}`);
    }
    return данные;
  } finally {
    сброситьКэшСчёта(режим, символ);
  }
}

/** Меняет только количество открытого ордера, id остаётся прежним (POST /openApi/swap/v1/trade/amend). */
export async function изменитьКолвоОрдера(режим: Режим, символ: string, orderId: string, quantity: number) {
  return запросБиржи(режим, "POST", "/openApi/swap/v1/trade/amend", { symbol: символ, orderId, quantity }).finally(() =>
    сброситьКэшСчёта(режим, символ)
  );
}

export async function заменитьОрдер(режим: Режим, параметры: Record<string, unknown>) {
  return запросБиржи(режим, "POST", "/openApi/swap/v1/trade/cancelReplace", {
    cancelReplaceMode: "STOP_ON_FAILURE",
    ...параметры,
  }).finally(() => сброситьКэшСчёта(режим, String(параметры.symbol ?? "") || undefined));
}

function рольТипа(тип: string): "tp" | "sl" | "лимит" | "другое" {
  const т = тип.toUpperCase();
  if (т.includes("TAKE_PROFIT") || т === "TP") return "tp";
  if (т.includes("STOP") || т === "SL") return "sl";
  if (т === "LIMIT") return "лимит";
  return "другое";
}

function условныйТип(тип: string): boolean {
  const роль = рольТипа(тип);
  return роль === "tp" || роль === "sl";
}

const ЧАСТО_ОДИН_ОРДЕР = /109201|once within 1 second|same order/i;
const последняяПерестановка = new Map<string, number>();

async function подождатьТотЖеОрдер(режим: Режим, id: string) {
  const ключ = `${режим}:${id}`;
  const ждать = (последняяПерестановка.get(ключ) ?? 0) + 1100 - Date.now();
  if (ждать > 0) await new Promise((r) => setTimeout(r, Math.min(ждать, 1100)));
}

function отметитьПерестановку(режим: Режим, ...ids: string[]) {
  const t = Date.now();
  for (const id of ids) if (id) последняяПерестановка.set(`${режим}:${id}`, t);
}

async function сПовтором<T>(запрос: () => Promise<T>): Promise<T> {
  try {
    return await запрос();
  } catch (ошибка) {
    if (!ЧАСТО_ОДИН_ОРДЕР.test(ошибка instanceof Error ? ошибка.message : "")) throw ошибка;
    await new Promise((r) => setTimeout(r, 1100));
    return запрос();
  }
}

/**
 * Перестановка ордера. Возвращает id нового ордера.
 * LIMIT и TP/SL: атомарный cancelReplace (STOP_ON_FAILURE) — как на бирже, один запрос.
 * TRIGGER_*: снять, и только если снялся — поставить новый (иначе двойной вход).
 */
export async function переставитьОрдер(режим: Режим, параметры: Record<string, unknown>): Promise<{ id: string; старый: string }> {
  const символ = String(параметры.symbol ?? "");
  const id = String(параметры.cancelOrderId ?? параметры.orderId ?? "");
  const тип = String(параметры.type ?? "LIMIT").toUpperCase();
  const лимит = тип === "LIMIT";
  const одностор = !параметры.positionSide || параметры.positionSide === "BOTH";
  const qty = Number(параметры.quantity);
  if (!(qty > 0)) throw new Error("нет количества для перестановки");
  const новый: Record<string, unknown> = {
    symbol: символ,
    side: параметры.side,
    positionSide: параметры.positionSide || "BOTH",
    type: тип,
    quantity: qty,
    workingType: лимит ? undefined : (параметры.workingType ?? "CONTRACT_PRICE"),
  };
  if (лимит) {
    const price = Number(параметры.price);
    if (!(price > 0)) throw new Error("нет цены для перестановки");
    новый.price = price;
    новый.timeInForce = параметры.timeInForce ?? "GTC";
    // Лимитка-тейк в одностороннем режиме: без reduceOnly после перестановки она стала бы входом в обратную сторону.
    if (параметры.reduceOnly && одностор) новый.reduceOnly = "true";
    if (параметры.takeProfit) новый.takeProfit = параметры.takeProfit;
    if (параметры.stopLoss) новый.stopLoss = параметры.stopLoss;
  } else {
    const stopPrice = Number(параметры.stopPrice ?? параметры.price);
    if (!(stopPrice > 0)) throw new Error("нет цены стопа для перестановки");
    новый.stopPrice = stopPrice;
  }

  await подождатьТотЖеОрдер(режим, id);

  if (условныйТип(тип) || лимит) {
    if (условныйТип(тип) && одностор) новый.reduceOnly = "true";
    let данные: Record<string, unknown>;
    try {
      данные = (await сПовтором(() => заменитьОрдер(режим, { ...новый, cancelOrderId: id }))) as Record<string, unknown>;
    } catch (ошибка) {
      if (ОРДЕРА_УЖЕ_НЕТ.test(ошибка instanceof Error ? ошибка.message : "")) {
        throw new Error("ордер уже исполнен или снят — не переставляем");
      }
      throw ошибка;
    }
    // Реальный ответ BingX: { cancelResult, replaceResult, newOrderResponse: { orderId } };
    // в старой документации — newOrderResult / newOrderId. Читаем оба вида.
    const неУдалось = (значение: unknown) => /FAIL|^false$/i.test(String(значение ?? "").trim());
    if (неУдалось(данные.cancelResult)) {
      throw new Error(`ордер уже исполнен или снят — не переставляем${данные.cancelMsg ? `: ${String(данные.cancelMsg)}` : ""}`);
    }
    const ответНового = (данные.newOrderResponse ?? данные.newOrder ?? {}) as Record<string, unknown>;
    if (неУдалось(данные.replaceResult ?? данные.newOrderResult)) {
      const причина = String(данные.replaceMsg ?? данные.newOrderMsg ?? "");
      throw new Error(`старый ордер снят, новый биржа не приняла${причина ? `: ${причина}` : ""} — поставьте заново`);
    }
    const новыйId = какИд(
      ответНового.orderId ?? ответНового.orderID ?? данные.newOrderId ?? данные.newOrderID ?? данные.orderId ?? данные.orderID
    );
    отметитьПерестановку(режим, id, новыйId);
    return { id: новыйId, старый: id };
  }

  const снятие = await отменитьОрдер(режим, символ, id);
  if (снятие.уже) throw new Error("ордер уже сработал или снят — не переставляем");
  const ордер = await сПовтором(() => выставитьОрдер(режим, новый));
  const новыйId = "id" in ордер ? String(ордер.id ?? "") : "";
  отметитьПерестановку(режим, id, новыйId);
  return { id: новыйId, старый: id };
}

export async function поставитьПлечо(режим: Режим, символ: string, плечо: number, сторона: string) {
  return запросБиржи(режим, "POST", "/openApi/swap/v2/trade/leverage", {
    symbol: символ,
    side: сторона,
    leverage: плечо,
  });
}

function списокИз(данные: unknown): Record<string, unknown>[] {
  if (Array.isArray(данные)) return данные as Record<string, unknown>[];
  if (данные && typeof данные === "object") {
    const объект = данные as Record<string, unknown>;
    if (Array.isArray(объект.list)) return объект.list as Record<string, unknown>[];
    if (Array.isArray(объект.orders)) return объект.orders as Record<string, unknown>[];
    if (Array.isArray(объект.positions)) return объект.positions as Record<string, unknown>[];
    if (Array.isArray(объект.fill_orders)) return объект.fill_orders as Record<string, unknown>[];
    if (Array.isArray(объект.fills)) return объект.fills as Record<string, unknown>[];
    if (Array.isArray(объект.tickers)) return объект.tickers as Record<string, unknown>[];
    if (Array.isArray(объект.data)) return объект.data as Record<string, unknown>[];
    return [объект];
  }
  return [];
}

function времяБиржи(значение: unknown): number {
  const n = Number(значение);
  if (Number.isFinite(n) && n > 1e11) return n;
  if (Number.isFinite(n) && n > 1e9) return n * 1000;
  const дата = Date.parse(String(значение ?? ""));
  return Number.isFinite(дата) ? дата : 0;
}

function разобратьИсториюПозиции(сырой: Record<string, unknown>): СделкаИстории | null {
  const символ = String(сырой.symbol ?? сырой.s ?? "");
  if (!символ) return null;
  const колво = число(сырой.closePositionAmt ?? сырой.positionAmt ?? сырой.qty ?? сырой.volume ?? сырой.availableAmt);
  const pnl = число(сырой.realisedProfit ?? сырой.realizedProfit ?? сырой.realisedPnl ?? сырой.pnl);
  const время = времяБиржи(сырой.closeTime ?? сырой.updateTime ?? сырой.time ?? сырой.openTime);
  const id = какИд(сырой.positionId ?? сырой.tradeId ?? сырой.orderId ?? `${символ}-${время}`);
  if (!время && !колво && !pnl) return null;
  return {
    id,
    время,
    символ,
    сторона: String(сырой.positionSide ?? сырой.ps ?? сырой.side ?? ""),
    колво: Math.abs(колво),
    вход: число(сырой.avgPrice ?? сырой.entryPrice ?? сырой.openAvgPrice ?? сырой.ep),
    выход: число(сырой.avgClosePrice ?? сырой.closeAvgPrice ?? сырой.closePrice ?? сырой.price),
    pnl,
    комиссия: число(сырой.positionCommission ?? сырой.commission ?? сырой.fee),
  };
}

function разобратьИсполнение(сырой: Record<string, unknown>): СделкаИстории | null {
  const символ = String(сырой.symbol ?? сырой.s ?? "");
  if (!символ) return null;
  const колво = число(сырой.qty ?? сырой.volume ?? сырой.filledQty ?? сырой.origQty);
  const pnl = число(сырой.realizedPnl ?? сырой.realisedPnl ?? сырой.pnl ?? сырой.income);
  const время = времяБиржи(сырой.time ?? сырой.filledTm ?? сырой.T ?? сырой.tradeTime);
  const id = какИд(сырой.tradeId ?? сырой.fillId ?? сырой.tranId ?? сырой.orderId ?? `${символ}-${время}-${колво}`);
  if (!время && !колво && !pnl) return null;
  const цена = число(сырой.price ?? сырой.avgPrice ?? сырой.p);
  // Для кругов важна сторона ордера (BUY/SELL), а не positionSide.
  const сторонаОрдера = String(сырой.side ?? сырой.S ?? "");
  const сторонаПозиции = String(сырой.positionSide ?? сырой.ps ?? "");
  return {
    id,
    время,
    символ,
    сторона: сторонаОрдера || сторонаПозиции,
    колво: Math.abs(колво),
    вход: 0,
    выход: цена,
    pnl,
    комиссия: число(сырой.commission ?? сырой.fee),
  };
}

function слитьСделки(список: СделкаИстории[]): СделкаИстории[] {
  const карта = new Map<string, СделкаИстории>();
  for (const с of список) {
    const ключ = с.id || `${с.символ}:${с.время}:${с.колво}`;
    const был = карта.get(ключ);
    if (!был) {
      карта.set(ключ, с);
      continue;
    }
    карта.set(ключ, {
      ...был,
      колво: был.колво || с.колво,
      вход: был.вход || с.вход,
      выход: был.выход || с.выход,
      pnl: был.pnl || с.pnl,
      комиссия: был.комиссия || с.комиссия,
      сторона: был.сторона || с.сторона,
    });
  }
  return [...карта.values()];
}

function короткий(сторона: string): boolean {
  return /SHORT|SELL/i.test(сторона) && !/BUY/i.test(сторона);
}

function купил(сторона: string): boolean {
  return /BUY|LONG/i.test(сторона) && !/SELL|SHORT/i.test(сторона);
}

function продал(сторона: string): boolean {
  return /SELL|SHORT/i.test(сторона) && !/BUY|LONG/i.test(сторона);
}

function собратьКруги(исполнения: СделкаИстории[], доходы: СделкаИстории[]): СделкаИстории[] {
  const поВремени = исполнения
    .filter((с) => с.колво && (с.выход || с.вход))
    .sort((а, б) => а.время - б.время || а.id.localeCompare(б.id));
  const открытые = new Map<string, СделкаИстории>();
  const закрытые: СделкаИстории[] = [];
  for (const с of поВремени) {
    const ключ = с.символ;
    const был = открытые.get(ключ);
    const цена = с.выход || с.вход;
    if (!был) {
      открытые.set(ключ, { ...с, вход: цена, выход: 0 });
      continue;
    }
    const добор =
      Math.abs(с.время - был.время) < 2500 &&
      ((купил(был.сторона) && купил(с.сторона)) || (продал(был.сторона) && продал(с.сторона)));
    if (добор) {
      const сумма = был.колво + с.колво;
      открытые.set(ключ, {
        ...был,
        колво: сумма,
        вход: ((был.вход || был.выход) * был.колво + цена * с.колво) / (сумма || 1),
        комиссия: был.комиссия + с.комиссия,
        pnl: был.pnl || с.pnl,
      });
      continue;
    }
    const вход = был.вход || был.выход;
    const выход = цена;
    const pnlСчёт = короткий(был.сторона) ? (вход - выход) * был.колво : (выход - вход) * был.колво;
    const доход = доходы.find((д) => д.символ === с.символ && Math.abs(д.время - с.время) < 15_000);
    закрытые.push({
      id: `круг:${с.символ}:${с.время}:${был.id}`,
      время: с.время,
      символ: с.символ,
      сторона: был.сторона || с.сторона,
      колво: был.колво,
      вход,
      выход,
      pnl: доход?.pnl || с.pnl || был.pnl || pnlСчёт,
      комиссия: был.комиссия + с.комиссия + (доход?.комиссия ?? 0),
    });
    открытые.delete(ключ);
  }
  return закрытые.sort((а, б) => б.время - а.время);
}

const кэшИстории = new Map<string, { время: number; сделки: СделкаИстории[] }>();

export async function историяСделок(режим: Режим, _запасныеСимволы: string[] = [], сброситьКэш = false): Promise<СделкаИстории[]> {
  const ключКэша = `история:${режим}`;
  const сейчас = Date.now();
  const кэш = кэшИстории.get(ключКэша);
  // «Срочно» после сделки — но не чаще раза в 3 с на все вкладки.
  if (кэш && сейчас - кэш.время < (сброситьКэш ? 3_000 : 12_000)) return кэш.сделки;

  const конец = сейчас;
  const начало = конец - 7 * 24 * 60 * 60 * 1000;
  const найденные: СделкаИстории[] = [];

  // Income = быстрый PnL; fills на demo часто висят — обрезаем 2.8с.
  const [доход, исполнения] = await Promise.all([
    запросБиржи(режим, "GET", "/openApi/swap/v2/user/income", {
      incomeType: "REALIZED_PNL",
      startTime: начало,
      endTime: конец,
      limit: 100,
    }).catch(() => null),
    Promise.race([
      запросБиржи(режим, "GET", "/openApi/swap/v2/trade/allFillOrders", {
        tradingUnit: "COIN",
        startTs: начало,
        endTs: конец,
      }).catch(() => null),
      new Promise<null>((r) => setTimeout(() => r(null), 2800)),
    ]),
  ]);

  if (исполнения && typeof исполнения === "object") {
    for (const с of списокИз(исполнения).map(разобратьИсполнение)) if (с) найденные.push(с);
  }
  if (доход && typeof доход === "object") {
    for (const с of списокИз(доход).map(разобратьИсполнение)) if (с) найденные.push(с);
  }

  const смешанные = слитьСделки(найденные);
  const исполненияТолько = смешанные.filter((с) => с.колво && (с.выход || с.вход));
  const доходы = смешанные.filter((с) => Math.abs(с.pnl) > 0 && !с.колво);
  const круги = собратьКруги(исполненияТолько, доходы);
  const доходыБезКруга = доходы
    .filter((д) => !круги.some((к) => к.символ === д.символ && Math.abs(к.время - д.время) < 15_000))
    .map((д) => ({ ...д, id: д.id || `pnl:${д.символ}:${д.время}` }));
  const позиции = смешанные.filter((с) => с.вход && с.выход && с.колво);
  const база = круги.length
    ? [...круги, ...доходыБезКруга]
    : позиции.length
      ? позиции
      : смешанные.filter((с) => с.pnl || (с.колво && с.выход));
  const сделки = база.sort((а, б) => б.время - а.время).slice(0, 50);
  кэшИстории.set(ключКэша, { время: Date.now(), сделки });
  return сделки;
}

/** Последняя цена реального рынка: по ней исполняет и BingX, и demo-кошелёк. */
export async function ценаРынка(символ: string): Promise<number> {
  const ответ = await fetch(`${REST_БАЗЫ[0]}/openApi/swap/v2/quote/ticker?symbol=${символ}`, {
    cache: "no-store",
    signal: AbortSignal.timeout(5000),
  });
  const json = jsonБиржи(await ответ.text());
  const данные = (json.data ?? {}) as Record<string, unknown>;
  return число(данные.lastPrice);
}

export type ИтогPnl = {
  /** PnL закрытых сделок (движение цены). */
  реализовано: number;
  /** Комиссии (отрицательное число). */
  комиссии: number;
  фандинг: number;
  /** реализовано + комиссии + фандинг. */
  итого: number;
  сделок: number;
  /** С какого момента есть данные (биржа отдаёт ~3 месяца). */
  с: number;
  /** Последняя запись в income; demo-журнал доходов отстаёт на сутки+. */
  по?: number;
  /** Сколько сделок добрано из исполнений (их ещё нет в income). */
  изИсполнений?: number;
};

const ОКНО_ДОХОДА_МС = 7 * 24 * 60 * 60 * 1000;
const ГЛУБИНА_ДОХОДА_МС = 90 * 24 * 60 * 60 * 1000;
/** income тяжёлый для лимита BingX — между запросами пауза. */
const ПАУЗА_ДОХОДА_МС = 1500;
/** Подряд пустых недель — дальше счёт не жил. */
const ПУСТЫХ_ОКОН_СТОП = 3;
const ФАЙЛ_ОКОН = path.join(process.cwd(), "данные", "pnl-окна.json");
/** Закрытые 7-дневные окна не меняются — считаем один раз и храним на диске. */
const кэшОконДохода = new Map<string, ИтогPnl>(читатьОкнаДохода());
const кэшИтога = new Map<string, { время: number; итог: ИтогPnl }>();
const итогВРаботе = new Map<string, Promise<ИтогPnl>>();

function читатьОкнаДохода(): [string, ИтогPnl][] {
  try {
    return Object.entries(JSON.parse(fs.readFileSync(ФАЙЛ_ОКОН, "utf8")) as Record<string, ИтогPnl>);
  } catch {
    return [];
  }
}

function писатьОкнаДохода() {
  try {
    fs.mkdirSync(path.dirname(ФАЙЛ_ОКОН), { recursive: true });
    fs.writeFileSync(ФАЙЛ_ОКОН, JSON.stringify(Object.fromEntries(кэшОконДохода)), "utf8");
  } catch {
    /* кэш не критичен */
  }
}

function пустойИтог(): ИтогPnl {
  return { реализовано: 0, комиссии: 0, фандинг: 0, итого: 0, сделок: 0, с: 0 };
}

async function итогОкна(режим: Режим, начало: number, конец: number): Promise<ИтогPnl> {
  const итог = пустойИтог();
  let от = начало;
  // income отдаёт до 1000 строк; если упёрлись — листаем от последнего времени.
  for (let страница = 0; страница < 10; страница += 1) {
    const сырые = await запросБиржи(режим, "GET", "/openApi/swap/v2/user/income", {
      startTime: от,
      endTime: конец,
      limit: 1000,
    });
    const строки = списокИз(сырые);
    let последнее = от;
    for (const с of строки) {
      const тип = String(с.incomeType ?? "").toUpperCase();
      const сумма = число(с.income);
      const время = времяБиржи(с.time);
      if (время > последнее) последнее = время;
      if (время && (!итог.с || время < итог.с)) итог.с = время;
      if (время > (итог.по ?? 0)) итог.по = время;
      if (тип === "REALIZED_PNL") {
        итог.реализовано += сумма;
        итог.сделок += 1;
      } else if (тип === "TRADING_FEE") итог.комиссии += сумма;
      else if (тип === "FUNDING_FEE") итог.фандинг += сумма;
    }
    if (строки.length < 1000 || последнее <= от) break;
    от = последнее + 1;
    await new Promise((r) => setTimeout(r, ПАУЗА_ДОХОДА_МС));
  }
  итог.итого = итог.реализовано + итог.комиссии + итог.фандинг;
  return итог;
}

/** PnL за всю доступную историю счёта (income ~90 дней, окна по 7 дней). */
export async function итогPnlСчёта(режим: Режим, сброситьКэш = false): Promise<ИтогPnl> {
  const ключ = `итог:${режим}`;
  const кэш = кэшИтога.get(ключ);
  if (кэш && (Date.now() - кэш.время < (сброситьКэш ? 5_000 : 30_000) || restЗаблокирован())) return кэш.итог;
  const идёт = итогВРаботе.get(ключ);
  if (идёт) return идёт;
  const работа = посчитатьИтог(режим, ключ).finally(() => итогВРаботе.delete(ключ));
  итогВРаботе.set(ключ, работа);
  return работа;
}

async function посчитатьИтог(режим: Режим, ключ: string): Promise<ИтогPnl> {
  const кэш = кэшИтога.get(ключ);
  const сейчас = Date.now();
  // Окна привязаны к полуночи UTC — ключи закрытых недель стабильны между перезапусками.
  const сутки = 24 * 60 * 60 * 1000;
  const якорь = Math.ceil(сейчас / сутки) * сутки;
  const граница = якорь - ГЛУБИНА_ДОХОДА_МС;
  const итог = пустойИтог();
  let пустыхПодряд = 0;
  let запрошено = 0;
  let новыеОкна = false;
  try {
    for (let конец = якорь; конец > граница; конец -= ОКНО_ДОХОДА_МС) {
      const начало = конец - ОКНО_ДОХОДА_МС;
      const закрытое = конец <= сейчас;
      const ключОкна = `${режим}:${начало}`;
      let окно = закрытое ? кэшОконДохода.get(ключОкна) : undefined;
      if (!окно) {
        if (запрошено > 0) await new Promise((r) => setTimeout(r, ПАУЗА_ДОХОДА_МС));
        окно = await итогОкна(режим, начало, Math.min(конец, сейчас));
        запрошено += 1;
        if (закрытое) {
          кэшОконДохода.set(ключОкна, окно);
          новыеОкна = true;
        }
      }
      итог.реализовано += окно.реализовано;
      итог.комиссии += окно.комиссии;
      итог.фандинг += окно.фандинг;
      итог.сделок += окно.сделок;
      if (окно.с && (!итог.с || окно.с < итог.с)) итог.с = окно.с;
      const поОкна = окно.по ?? (окно.сделок ? Math.min(конец, сейчас) : 0);
      if (поОкна > (итог.по ?? 0)) итог.по = поОкна;
      пустыхПодряд = окно.сделок || окно.комиссии || окно.фандинг ? 0 : пустыхПодряд + 1;
      if (пустыхПодряд >= ПУСТЫХ_ОКОН_СТОП) break;
    }
  } catch (ошибка) {
    if (новыеОкна) писатьОкнаДохода();
    if (кэш) return кэш.итог;
    throw ошибка;
  }
  if (новыеОкна) писатьОкнаДохода();
  try {
    const хвост = await кругиПосле(режим, итог.по ?? 0);
    for (const к of хвост) {
      итог.реализовано += к.pnl;
      итог.комиссии += к.комиссия;
      итог.сделок += 1;
    }
    итог.изИсполнений = хвост.length;
  } catch {
    /* без хвоста — хотя бы income */
  }
  итог.итого = итог.реализовано + итог.комиссии + итог.фандинг;
  кэшИтога.set(ключ, { время: Date.now(), итог });
  return итог;
}

/** Закрытые круги из исполнений позже `после` — то, чего ещё нет в income. */
async function кругиПосле(режим: Режим, после: number): Promise<СделкаИстории[]> {
  const конец = Date.now();
  const начало = конец - 7 * 24 * 60 * 60 * 1000;
  if (после >= конец - 60_000) return [];
  const сырые = await запросБиржи(режим, "GET", "/openApi/swap/v2/trade/allFillOrders", {
    tradingUnit: "COIN",
    startTs: начало,
    endTs: конец,
  });
  const исполнения = списокИз(сырые)
    .map(разобратьИсполнение)
    .filter((с): с is СделкаИстории => Boolean(с));
  const порог = Math.max(после, начало) + 15_000;
  return собратьКруги(исполнения, []).filter((к) => к.время > порог);
}

/** Все бессрочные USDT-контракты, которые биржа сейчас отдаёт в торговлю. */
export async function списокБессрочныхUsdt(): Promise<string[]> {
  const [тикерыСырые, контрактыСырые] = await Promise.all([
    запросПубличный("/openApi/swap/v2/quote/ticker"),
    запросПубличный("/openApi/swap/v2/quote/contracts"),
  ]);
  const активные = new Set(
    списокИз(контрактыСырые)
      .filter((к) => {
        const имя = String(к.symbol ?? "");
        const валюта = String(к.currency ?? к.assetType ?? "USDT").toUpperCase();
        const статус = число(к.status, 1) === 1;
        const открыт = String(к.apiStateOpen ?? "true") !== "false";
        const неСнят = число(к.offTime) === 0;
        return статус && открыт && неСнят && валюта === "USDT" && этоUsdtБессрочный(имя);
      })
      .map((к) => String(к.symbol))
  );
  return [...new Set(списокИз(тикерыСырые).map((т) => String(т.symbol ?? "")).filter((с) => активные.has(с)))].sort();
}

export async function отобратьРынок(режим: Режим): Promise<{
  режим: Режим;
  обновлено: number;
  wsРынок: string;
  btc: { цена: number; изменение24ч: number };
  монеты: МонетаСкринера[];
  каталог: КаталогМонета[];
}> {
  // Публичные котировки: у них свой лимит, бан подписанных запросов счёта сетку монет не обнуляет.
  const [тикерыСырые, премииСырые, контрактыСырые] = await Promise.all([
    запросПубличный("/openApi/swap/v2/quote/ticker"),
    запросПубличный("/openApi/swap/v2/quote/premiumIndex"),
    запросПубличный("/openApi/swap/v2/quote/contracts"),
  ]);

  const активные = new Set(
    списокИз(контрактыСырые)
      .filter((к) => {
        const символ = String(к.symbol ?? "");
        const валюта = String(к.currency ?? к.assetType ?? "USDT").toUpperCase();
        const статус = число(к.status, 1) === 1;
        const открыт = String(к.apiStateOpen ?? "true") !== "false";
        const неСнят = число(к.offTime) === 0;
        return статус && открыт && неСнят && валюта === "USDT" && этоUsdtБессрочный(символ);
      })
      .map((к) => String(к.symbol))
  );

  const тикеры = списокИз(тикерыСырые) as Тикер[];
  const фандингПоСимволу = new Map<string, number>();
  for (const строка of списокИз(премииСырые)) {
    const символ = String(строка.symbol ?? "");
    if (символ) фандингПоСимволу.set(символ, число(строка.lastFundingRate ?? строка.fundingRate));
  }

  const btcТикер = тикеры.find((т) => т.symbol === "BTC-USDT");
  const btc = {
    цена: число(btcТикер?.lastPrice),
    изменение24ч: число(btcТикер?.priceChangePercent),
  };

  const всеМонеты = тикеры
    .filter((т) => активные.has(String(т.symbol ?? "")) && этоUsdtБессрочный(String(т.symbol ?? "")))
    .map((т) => {
      const цена = число(т.lastPrice);
      const открытие = число(т.openPrice, цена);
      const максимум = число(т.highPrice);
      const минимум = число(т.lowPrice);
      const бид = число(т.bidPrice);
      const аск = число(т.askPrice);
      const изменение24ч = число(т.priceChangePercent);
      const оборотUsdt = число(т.quoteVolume);
      return {
        символ: т.symbol as string,
        цена,
        изменение24ч,
        изменениеАбс: число(т.priceChange),
        оборотUsdt,
        объёмБазы: число(т.volume),
        максимум24ч: максимум,
        минимум24ч: минимум,
        спредПкт: цена && бид && аск ? ((аск - бид) / цена) * 100 : 0,
        бид,
        аск,
        волатильность: открытие ? ((максимум - минимум) / открытие) * 100 : 0,
        сделки24ч: число(т.count),
        корреляцияBtc: корреляцияСBtc(изменение24ч, btc.изменение24ч),
        фандинг: фандингПоСимволу.get(т.symbol as string) ?? 0,
        открытыйИнтерес: 0,
        балл: 0,
      } satisfies МонетаСкринера;
    });

  const поФильтрам = (объёмМин: number, волатильностьМин: number) =>
    всеМонеты.filter(
      (м) =>
        м.цена > 0 &&
        м.оборотUsdt >= объёмМин &&
        м.волатильность >= волатильностьМин &&
        Math.abs(м.изменение24ч) <= 80 &&
        (м.спредПкт === 0 || м.спредПкт < 0.2) &&
        м.символ !== "BTC-USDT"
    );

  let кандидаты = поФильтрам(8_000_000, 4);
  if (кандидаты.length < 9) кандидаты = поФильтрам(4_000_000, 2.5);
  if (кандидаты.length < 9) кандидаты = поФильтрам(2_000_000, 1.5);

  const волРяд = кандидаты.map((м) => Math.log1p(м.волатильность));
  const обРяд = кандидаты.map((м) => Math.log1p(м.оборотUsdt));
  const измРяд = кандидаты.map((м) => Math.abs(м.изменение24ч));
  const сдРяд = кандидаты.map((м) => Math.log1p(м.сделки24ч));
  const естьСделки = кандидаты.some((м) => м.сделки24ч > 0);

  const предварительныйБалл = (монета: МонетаСкринера) => {
    const интересВолы = нормализовать(волРяд, Math.log1p(монета.волатильность));
    const интересОбъёма = нормализовать(обРяд, Math.log1p(монета.оборотUsdt));
    const интересДвижения = нормализовать(измРяд, Math.abs(монета.изменение24ч));
    const интересСделок = естьСделки ? нормализовать(сдРяд, Math.log1p(монета.сделки24ч)) : интересОбъёма;
    return интересВолы * 0.3 + интересОбъёма * 0.22 + интересСделок * 0.13 + интересДвижения * 0.1;
  };

  for (const монета of кандидаты) монета.балл = Number(предварительныйБалл(монета).toFixed(4));
  кандидаты.sort((а, б) => б.балл - а.балл);
  кандидаты = кандидаты.slice(0, Math.max(9, Math.min(36, кандидаты.length)));

  try {
    const btcСвечи = await получитьСвечи("BTC-USDT", "15m", 64);
    await Promise.all(
      кандидаты.map(async (монета) => {
        try {
          const свечи = await получитьСвечи(монета.символ, "15m", 64);
          монета.корреляцияBtc = корреляцияПоСвечам(свечи, btcСвечи);
        } catch (ошибка) {
          монета.корреляцияBtc = 0.5;
          console.warn(`[рынок] корр ${монета.символ}:`, ошибка instanceof Error ? ошибка.message : ошибка);
        }
      })
    );
  } catch (ошибка) {
    console.warn("[рынок] корреляция по свечам недоступна:", ошибка instanceof Error ? ошибка.message : ошибка);
  }

  for (const монета of кандидаты) {
    const независимость = 1 - Math.abs(монета.корреляцияBtc);
    монета.балл = Number((предварительныйБалл(монета) + независимость * 0.25).toFixed(4));
  }

  кандидаты.sort((а, б) => б.балл - а.балл);
  const топ = кандидаты.slice(0, 9);
  const каталог = [...всеМонеты]
    .sort((а, б) => б.оборотUsdt - а.оборотUsdt)
    .map((м) => ({
      символ: м.символ,
      цена: м.цена,
      изменение24ч: м.изменение24ч,
      оборотUsdt: м.оборотUsdt,
    }));
  return {
    режим,
    обновлено: Date.now(),
    wsРынок: WS_РЫНКА,
    btc,
    монеты: топ,
    каталог,
  };
}

const АКЦИИ_И_НЕКРИПТО = new Set([
  "AAPL", "TSLA", "NVDA", "AMZN", "META", "GOOG", "GOOGL", "MSFT", "NFLX", "AMD", "INTC", "BABA", "NIO",
  "COIN", "HOOD", "PLTR", "SOFI", "RIVN", "LCID", "GME", "AMC", "UBER", "ABNB", "SHOP", "SQ", "PYPL",
  "GOLD", "SILVER", "XAU", "XAG", "OIL", "BRENT", "WTI", "NATGAS", "COPPER", "NICKEL",
  "SPX", "SPY", "QQQ", "NAS100", "NDX", "US30", "DJ30", "DJI", "UK100", "GER40", "JPN225", "DE40",
]);

function этоUsdtБессрочный(символ: string): boolean {
  if (!/^[A-Z0-9]{2,15}-USDT$/.test(символ)) return false;
  const база = символ.replace(/-USDT$/, "");
  if (АКЦИИ_И_НЕКРИПТО.has(база)) return false;
  if (/USD$|GOLD|SILVER|INDEX|STOCK|EQUITY|SHARE/.test(база)) return false;
  if (/\dUSD/.test(база)) return false;
  return true;
}

export const ИНТЕРВАЛ_ТОПА_МС = 6 * 60 * 60 * 1000;
export const ВЕРСИЯ_ОТБОРА = 5;
export const СМЕЩЕНИЕ_ЕКБ_МС = 5 * 60 * 60 * 1000;
const ПУТЬ_ТОПА = path.join(process.cwd(), "данные", "топ.json");

export function форматЕкб(мс = Date.now()): string {
  const дата = new Date(мс + СМЕЩЕНИЕ_ЕКБ_МС);
  const п = (n: number) => String(n).padStart(2, "0");
  return `${дата.getUTCFullYear()}-${п(дата.getUTCMonth() + 1)}-${п(дата.getUTCDate())} ${п(дата.getUTCHours())}:${п(дата.getUTCMinutes())}:${п(дата.getUTCSeconds())}`;
}

export type КаталогМонета = {
  символ: string;
  цена: number;
  изменение24ч: number;
  оборотUsdt: number;
};

export type СохранённыйТоп = {
  пояс: string;
  интервалЧасов: number;
  версияОтбора: number;
  обновлено: number;
  обновленоЕкб: string;
  следующееОбновление: number;
  следующееОбновлениеЕкб: string;
  режим: Режим;
  wsРынок: string;
  btc: { цена: number; изменение24ч: number };
  монеты: МонетаСкринера[];
  каталог?: КаталогМонета[];
};

export function прочитатьСохранённыйТоп(): СохранённыйТоп | null {
  try {
    if (!fs.existsSync(ПУТЬ_ТОПА)) return null;
    const текст = fs.readFileSync(ПУТЬ_ТОПА, "utf8");
    const данные = JSON.parse(текст) as СохранённыйТоп;
    if (!Array.isArray(данные.монеты) || данные.монеты.length === 0) return null;
    return данные;
  } catch (ошибка) {
    console.warn("[топ-файл] не прочитан:", ошибка instanceof Error ? ошибка.message : ошибка);
    return null;
  }
}

export function топНужноОбновить(сохранённый: СохранённыйТоп | null): boolean {
  if (!сохранённый?.обновлено) return true;
  if (сохранённый.версияОтбора !== ВЕРСИЯ_ОТБОРА) return true;
  const дедлайн = сохранённый.следующееОбновление || сохранённый.обновлено + ИНТЕРВАЛ_ТОПА_МС;
  return Date.now() >= дедлайн;
}

export function сохранитьТоп(снимок: {
  режим: Режим;
  обновлено: number;
  wsРынок: string;
  btc: { цена: number; изменение24ч: number };
  монеты: МонетаСкринера[];
  каталог?: КаталогМонета[];
}): СохранённыйТоп {
  const следующее = снимок.обновлено + ИНТЕРВАЛ_ТОПА_МС;
  const пакет: СохранённыйТоп = {
    пояс: "UTC+5 Екатеринбург",
    интервалЧасов: 6,
    версияОтбора: ВЕРСИЯ_ОТБОРА,
    обновлено: снимок.обновлено,
    обновленоЕкб: форматЕкб(снимок.обновлено),
    следующееОбновление: следующее,
    следующееОбновлениеЕкб: форматЕкб(следующее),
    режим: снимок.режим,
    wsРынок: снимок.wsРынок,
    btc: снимок.btc,
    монеты: снимок.монеты.slice(0, 9),
    каталог: снимок.каталог ?? [],
  };
  fs.mkdirSync(path.dirname(ПУТЬ_ТОПА), { recursive: true });
  fs.writeFileSync(ПУТЬ_ТОПА, JSON.stringify(пакет, null, 2), "utf8");
  console.log(`[топ] обновлён ${пакет.монеты.length} · каталог ${пакет.каталог?.length ?? 0} · ${пакет.следующееОбновлениеЕкб} ЕКБ`);
  return пакет;
}
