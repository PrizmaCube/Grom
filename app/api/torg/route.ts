import { NextRequest, NextResponse } from "next/server";
import {
  выставитьОрдер,
  изменитьКолвоОрдера,
  нормализоватьРежим,
  отменитьВсеОрдера,
  отменитьОрдер,
  поставитьПлечо,
  переставитьОрдер,
  restЗаблокирован,
  секундПаузыRest,
  снимокСчёта,
  снимокТорговли,
  спекаКонтракта,
  ценаРынка,
  type Режим,
} from "@/библиотека/биржа";
import { демоДействие, демоСнимок } from "@/библиотека/демо-счёт";

const СИМВОЛ = /^[A-Z0-9]{2,15}-USDT$/;

/** Одна защита на позицию за это время: повтор от любой вкладки не ставит второй стоп. */
const ЗАЩИТА_ЖИВЁТ_МС = 60_000;
const последниеЗащиты = new Map<string, number>();
/** Одинаковые запросы, пришедшие одновременно (две вкладки, двойной клик), ждут один ответ биржи. */
const вПути = new Map<string, Promise<Ответ>>();
let паузаЗалогирована = 0;

type Ответ = { статус: number; тело: Record<string, unknown> };

const ок = (тело: Record<string, unknown> = {}): Ответ => ({ статус: 200, тело: { ок: true, ...тело } });
const отказ = (ошибка: string, статус = 400): Ответ => ({ статус, тело: { ошибка } });

function ключЗапроса(действие: string, символ: string, тело: Record<string, unknown>): string {
  return [действие, символ, тело.id ?? "", тело.позиция ?? "", тело.сторона ?? "", тело.цена ?? "", тело.колво ?? "", тело.плечо ?? "", тело.тип ?? ""].join("|");
}

function ключЗащиты(действие: string, символ: string, позиция: unknown) {
  return `${действие}|${символ}|${позиция ?? ""}`;
}

function забытьЗащиты(символ: string) {
  for (const ключ of [...последниеЗащиты.keys()]) if (ключ.includes(`|${символ}|`)) последниеЗащиты.delete(ключ);
}

function логПаузы(текст: string) {
  if (Date.now() - паузаЗалогирована < 30_000) return;
  паузаЗалогирована = Date.now();
  console.warn(`[апи/торг] ${текст}`);
}

const пауза = (мс: number) => new Promise((r) => setTimeout(r, мс));
const ПОЗИЦИИ_ЕЩЁ_НЕТ = /10120|No position to close/i;

function защитаКЛимитке(тело: Record<string, unknown>) {
  const sl = Number(тело.sl);
  const tp = Number(тело.tp);
  return {
    ...(sl > 0 ? { stopLoss: { type: "STOP_MARKET", stopPrice: sl, workingType: "CONTRACT_PRICE" } } : {}),
    // Тейк лимитной ценой: при касании выставится лимитка ровно по TP — без проскальзывания рынка.
    ...(tp > 0 ? { takeProfit: { type: "TAKE_PROFIT", stopPrice: tp, price: tp, workingType: "CONTRACT_PRICE" } } : {}),
  };
}

/** TP — обычная лимитка в стакане на закрытие (maker, без проскальзывания), как в Tiger Trade. */
async function лимиткаТейк(режим: Режим, символ: string, тело: Record<string, unknown>) {
  const price = Number(тело.цена);
  const quantity = Number(тело.колво);
  const хедж = тело.позиция === "LONG" || тело.позиция === "SHORT";
  const ордер = {
    symbol: символ,
    side: тело.сторона,
    positionSide: тело.позиция,
    type: "LIMIT",
    price,
    quantity,
    timeInForce: "GTC",
    // В хедже закрытие задаёт positionSide; reduceOnly там биржа не принимает.
    ...(хедж ? {} : { reduceOnly: "true" }),
  };
  try {
    return await выставитьОрдер(режим, ордер);
  } catch (ошибка) {
    // Лимитку закрытия только что исполнившейся позиции биржа ещё не видит — ждём и повторяем.
    if (!ПОЗИЦИИ_ЕЩЁ_НЕТ.test(ошибка instanceof Error ? ошибка.message : "")) throw ошибка;
    await пауза(500);
    return выставитьОрдер(режим, ордер);
  }
}

export const dynamic = "force-dynamic";

export async function GET(запрос: NextRequest) {
  const режим = нормализоватьРежим(запрос.nextUrl.searchParams.get("режим"));
  const символ = (запрос.nextUrl.searchParams.get("символ") ?? "").toUpperCase();
  try {
    if (символ && !СИМВОЛ.test(символ)) {
      return NextResponse.json({ ошибка: "Неверный символ" }, { status: 400 });
    }
    if (символ && запрос.nextUrl.searchParams.get("цена") === "1") {
      const цена = await ценаРынка(символ);
      return NextResponse.json({ исполнение: цена, рынок: цена });
    }
    if (режим === "demo") {
      if (!символ) return NextResponse.json(демоСнимок());
      return NextResponse.json({ ...демоСнимок(символ), спека: await спекаКонтракта(символ) });
    }
    if (!символ) {
      const проверить = (запрос.nextUrl.searchParams.get("проверить") ?? "")
        .split(",")
        .map((с) => с.trim().toUpperCase())
        .filter((с) => СИМВОЛ.test(с));
      const счёт = await снимокСчёта(режим, проверить);
      return NextResponse.json(счёт);
    }
    const снимок = await снимокТорговли(режим, символ);
    return NextResponse.json(снимок);
  } catch (ошибка) {
    const сообщение = ошибка instanceof Error ? ошибка.message : "Ошибка снимка";
    if (/100410/.test(сообщение)) {
      логПаузы(`снимок ${символ || "все"}: ${сообщение}`);
      return NextResponse.json({ ошибка: сообщение }, { status: 429 });
    }
    console.error(`[апи/торг] снимок ${символ || "все"}: ${сообщение}`);
    return NextResponse.json({ ошибка: сообщение }, { status: 502 });
  }
}

async function исполнить(режим: Режим, действие: string, символ: string, тело: Record<string, unknown>): Promise<Ответ> {
  if (режим === "demo") {
    const результат = await демоДействие(действие, символ, тело);
    return результат ? ок(результат) : отказ("Неизвестное действие");
  }
  if (действие === "лимит") {
    const база = {
      symbol: символ,
      side: тело.сторона,
      positionSide: тело.позиция,
      type: "LIMIT",
      price: тело.цена,
      quantity: тело.колво,
      timeInForce: "GTC",
    };
    const защита = защитаКЛимитке(тело);
    try {
      return ок({ ордер: await выставитьОрдер(режим, { ...база, ...защита }) });
    } catch (ошибка) {
      const текст = ошибка instanceof Error ? ошибка.message : "";
      if (!Object.keys(защита).length || !/101400|Price must be/i.test(текст)) throw ошибка;
      console.warn(`[апи/торг] лимит ${символ}: ${текст} — лимитка без прикреплённых TP/SL`);
      return ок({ ордер: await выставитьОрдер(режим, база), безЗащиты: true });
    }
  }
  if (действие === "рынок") {
    const quantity = Number(тело.колво);
    if (!(quantity > 0)) return отказ("Нужно количество для рыночного входа");
    const база = { symbol: символ, side: тело.сторона, positionSide: тело.позиция, type: "MARKET", quantity };
    const защита = защитаКЛимитке(тело);
    try {
      return ок({ ордер: await выставитьОрдер(режим, { ...база, ...защита }) });
    } catch (ошибка) {
      // 101400: TP/SL уже по ту сторону текущей цены — входим без них, их поставит терминал.
      const текст = ошибка instanceof Error ? ошибка.message : "";
      if (!Object.keys(защита).length || !/101400|Price must be/i.test(текст)) throw ошибка;
      console.warn(`[апи/торг] рынок ${символ}: ${текст} — вход без прикреплённых TP/SL`);
      return ок({ ордер: await выставитьОрдер(режим, база), безЗащиты: true });
    }
  }
  if (действие === "стоп") {
    const stopPrice = Number(тело.цена);
    const quantity = Number(тело.колво);
    if (!(stopPrice > 0) || !(quantity > 0)) return отказ("Нужны цена и количество стопа");
    // TRIGGER_MARKET открывает позицию по триггеру; STOP_MARKET на BingX ждёт существующую позицию → 109420.
    const данные = await выставитьОрдер(режим, {
      symbol: символ,
      side: тело.сторона,
      positionSide: тело.позиция,
      type: "TRIGGER_MARKET",
      stopPrice,
      quantity,
      workingType: "CONTRACT_PRICE",
    });
    return ок({ ордер: данные });
  }
  if (действие === "tp" || действие === "sl") {
    const stopPrice = Number(тело.цена);
    const quantity = Number(тело.колво);
    if (!(stopPrice > 0)) return отказ("Нужна цена TP/SL");
    if (!(quantity > 0)) return отказ("Нужно количество позиции для TP/SL");
    if (действие === "tp") {
      const ордер = await лимиткаТейк(режим, символ, тело);
      return ок({ ордер: { ...ордер, закрытие: true } });
    }
    const общие = {
      symbol: символ,
      side: тело.сторона,
      positionSide: тело.позиция,
      type: "STOP_MARKET",
      stopPrice,
      quantity,
      workingType: "CONTRACT_PRICE",
    };
    const хедж = тело.позиция === "LONG" || тело.позиция === "SHORT";
    if (хедж) return ок({ ордер: await выставитьОрдер(режим, общие) });
    // Односторонний режим: reduceOnly с количеством; closePosition только без quantity.
    // 10120 — позиция ещё не зарегистрирована после исполнения лимитки, ждём и повторяем.
    const сReduce = { ...общие, reduceOnly: "true" };
    try {
      return ок({ ордер: await выставитьОрдер(режим, сReduce) });
    } catch (ошибка) {
      const текст = ошибка instanceof Error ? ошибка.message : "";
      if (ПОЗИЦИИ_ЕЩЁ_НЕТ.test(текст)) {
        await пауза(400);
        return ок({ ордер: await выставитьОрдер(режим, сReduce) });
      }
      if (!/109400|reduceOnly|reduce only/i.test(текст)) throw ошибка;
      const { quantity: _без, ...безКолва } = общие;
      void _без;
      try {
        return ок({ ордер: await выставитьОрдер(режим, { ...безКолва, closePosition: "true" }) });
      } catch (ошибка2) {
        const текст2 = ошибка2 instanceof Error ? ошибка2.message : "";
        if (!ПОЗИЦИИ_ЕЩЁ_НЕТ.test(текст2)) throw ошибка2;
        await пауза(400);
        return ок({ ордер: await выставитьОрдер(режим, сReduce) });
      }
    }
  }
  if (действие === "замена") {
    const тип = String(тело.тип ?? "LIMIT");
    const лимит = тип === "LIMIT";
    const данные = await переставитьОрдер(режим, {
      symbol: символ,
      cancelOrderId: String(тело.id ?? ""),
      side: тело.сторона,
      positionSide: тело.позиция,
      type: тип,
      quantity: тело.колво,
      price: лимит ? тело.цена : undefined,
      stopPrice: лимит ? undefined : тело.цена,
      timeInForce: лимит ? "GTC" : undefined,
      workingType: "CONTRACT_PRICE",
      reduceOnly: тело.закрытие ? "true" : undefined,
      ...защитаКЛимитке(тело),
    });
    return ок({ данные, ордер: данные });
  }
  if (действие === "размер") {
    const id = String(тело.id ?? "");
    const quantity = Number(тело.колво);
    if (!id || !(quantity > 0)) return отказ("Нужны id ордера и количество");
    try {
      await изменитьКолвоОрдера(режим, символ, id, quantity);
      return ок({ ордер: { id } });
    } catch (ошибка) {
      const текст = ошибка instanceof Error ? ошибка.message : "";
      if (/100410|109421|not exist/i.test(текст)) throw ошибка;
      // amend не взял этот тип ордера — переставляем с новым количеством.
      const тип = String(тело.тип ?? "LIMIT");
      const лимит = тип === "LIMIT";
      const данные = await переставитьОрдер(режим, {
        symbol: символ,
        cancelOrderId: id,
        side: тело.сторона,
        positionSide: тело.позиция,
        type: тип,
        quantity,
        price: лимит ? тело.цена : undefined,
        stopPrice: лимит ? undefined : тело.цена,
        timeInForce: лимит ? "GTC" : undefined,
        workingType: "CONTRACT_PRICE",
        reduceOnly: тело.закрытие ? "true" : undefined,
        ...защитаКЛимитке(тело),
      });
      return ок({ ордер: данные });
    }
  }
  if (действие === "отмена") {
    const рез = await отменитьОрдер(режим, символ, String(тело.id ?? ""));
    забытьЗащиты(символ);
    return ок({ уже: рез.уже });
  }
  if (действие === "отменаВсе") {
    await отменитьВсеОрдера(режим, символ);
    забытьЗащиты(символ);
    return ок();
  }
  if (действие === "закрыть") {
    const хедж = тело.позиция === "LONG" || тело.позиция === "SHORT";
    const база = { symbol: символ, side: тело.сторона, positionSide: тело.позиция, type: "MARKET", quantity: тело.колво };
    const ордер = хедж ? база : { ...база, reduceOnly: "true" };
    let последняя = "";
    for (let i = 0; i < 4; i += 1) {
      try {
        await выставитьОрдер(режим, ордер);
        return ок();
      } catch (ошибка) {
        последняя = ошибка instanceof Error ? ошибка.message : String(ошибка);
        if (!ПОЗИЦИИ_ЕЩЁ_НЕТ.test(последняя) || i === 3) throw ошибка;
        await пауза(300 * (i + 1));
      }
    }
    throw new Error(последняя);
  }
  if (действие === "плечо") {
    await поставитьПлечо(режим, символ, Number(тело.плечо), String(тело.сторона ?? "BOTH"));
    return ок();
  }
  return отказ("Неизвестное действие");
}

async function исполнитьБезопасно(режим: Режим, действие: string, символ: string, тело: Record<string, unknown>): Promise<Ответ> {
  const защита = действие === "tp" || действие === "sl";
  const ключЗ = ключЗащиты(действие, символ, тело.позиция);
  if (защита) {
    if (Date.now() - (последниеЗащиты.get(ключЗ) ?? 0) < ЗАЩИТА_ЖИВЁТ_МС) {
      return отказ(`${действие.toUpperCase()} уже поставлен минуту назад — второй не ставим`, 409);
    }
    последниеЗащиты.set(ключЗ, Date.now());
  }
  try {
    return await исполнить(режим, действие, символ, тело);
  } catch (ошибка) {
    const сообщение = ошибка instanceof Error ? ошибка.message : "Ошибка ордера";
    if (защита) последниеЗащиты.delete(ключЗ);
    if (/100410/.test(сообщение)) {
      логПаузы(`${действие} ${символ}: ${сообщение}`);
      return отказ(сообщение, 429);
    }
    console.error(`[апи/торг] ${действие} ${символ}: ${сообщение}`);
    return отказ(сообщение, 502);
  }
}

export async function POST(запрос: NextRequest) {
  const режим = нормализоватьРежим(запрос.nextUrl.searchParams.get("режим"));
  const тело = (await запрос.json().catch(() => ({}))) as Record<string, unknown>;
  const действие = String(тело.действие ?? "");
  const символ = String(тело.символ ?? "").toUpperCase();
  if (!СИМВОЛ.test(символ)) {
    return NextResponse.json({ ошибка: "Неверный символ" }, { status: 400 });
  }
  if (режим === "live" && restЗаблокирован()) {
    логПаузы("биржа на паузе — ордера не шлём, ждём");
    return NextResponse.json({ ошибка: `BingX: лимит частоты, пауза ${секундПаузыRest()}с` }, { status: 429 });
  }
  const ключ = `${режим}|${ключЗапроса(действие, символ, тело)}`;
  let задача = вПути.get(ключ);
  if (!задача) {
    задача = исполнитьБезопасно(режим, действие, символ, тело).finally(() => вПути.delete(ключ));
    вПути.set(ключ, задача);
  }
  const ответ = await задача;
  return NextResponse.json(ответ.тело, { status: ответ.статус });
}
