import { NextRequest, NextResponse } from "next/server";
import {
  выставитьОрдер,
  нормализоватьРежим,
  отменитьВсеОрдера,
  отменитьОрдер,
  поставитьПлечо,
  переставитьОрдер,
  снимокСчёта,
  снимокТорговли,
  ценыИсполнения,
} from "@/библиотека/биржа";

const СИМВОЛ = /^[A-Z0-9]{2,15}-USDT$/;

export const dynamic = "force-dynamic";

export async function GET(запрос: NextRequest) {
  const режим = нормализоватьРежим(запрос.nextUrl.searchParams.get("режим"));
  const символ = (запрос.nextUrl.searchParams.get("символ") ?? "").toUpperCase();
  try {
    if (!символ) {
      const проверить = (запрос.nextUrl.searchParams.get("проверить") ?? "")
        .split(",")
        .map((с) => с.trim().toUpperCase())
        .filter((с) => СИМВОЛ.test(с));
      const счёт = await снимокСчёта(режим, проверить);
      return NextResponse.json(счёт);
    }
    if (!СИМВОЛ.test(символ)) {
      return NextResponse.json({ ошибка: "Неверный символ" }, { status: 400 });
    }
    if (запрос.nextUrl.searchParams.get("цена") === "1") {
      return NextResponse.json(await ценыИсполнения(режим, символ));
    }
    const снимок = await снимокТорговли(режим, символ);
    return NextResponse.json(снимок);
  } catch (ошибка) {
    const сообщение = ошибка instanceof Error ? ошибка.message : "Ошибка снимка";
    console.error(`[апи/торг] снимок ${символ || "все"}: ${сообщение}`);
    return NextResponse.json({ ошибка: сообщение }, { status: 502 });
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
  try {
    if (действие === "лимит") {
      const параметры: Record<string, unknown> = {
        symbol: символ,
        side: тело.сторона,
        positionSide: тело.позиция,
        type: "LIMIT",
        price: тело.цена,
        quantity: тело.колво,
        timeInForce: "GTC",
      };
      const sl = Number(тело.sl);
      const tp = Number(тело.tp);
      if (sl > 0) {
        параметры.stopLoss = {
          type: "STOP_MARKET",
          stopPrice: sl,
          workingType: "CONTRACT_PRICE",
        };
      }
      if (tp > 0) {
        параметры.takeProfit = {
          type: "TAKE_PROFIT_MARKET",
          stopPrice: tp,
          workingType: "CONTRACT_PRICE",
        };
      }
      const данные = await выставитьОрдер(режим, параметры);
      return NextResponse.json({ ок: true, ордер: данные });
    }
    if (действие === "рынок") {
      const quantity = Number(тело.колво);
      if (!(quantity > 0)) {
        return NextResponse.json({ ошибка: "Нужно количество для рыночного входа" }, { status: 400 });
      }
      const параметры: Record<string, unknown> = {
        symbol: символ,
        side: тело.сторона,
        positionSide: тело.позиция,
        type: "MARKET",
        quantity,
      };
      const sl = Number(тело.sl);
      const tp = Number(тело.tp);
      if (sl > 0) {
        параметры.stopLoss = {
          type: "STOP_MARKET",
          stopPrice: sl,
          workingType: "CONTRACT_PRICE",
        };
      }
      if (tp > 0) {
        параметры.takeProfit = {
          type: "TAKE_PROFIT_MARKET",
          stopPrice: tp,
          workingType: "CONTRACT_PRICE",
        };
      }
      const данные = await выставитьОрдер(режим, параметры);
      return NextResponse.json({ ок: true, ордер: данные });
    }
    if (действие === "стоп") {
      const stopPrice = Number(тело.цена);
      const quantity = Number(тело.колво);
      if (!(stopPrice > 0) || !(quantity > 0)) {
        return NextResponse.json({ ошибка: "Нужны цена и количество стопа" }, { status: 400 });
      }
      // TRIGGER_MARKET открывает позицию по триггеру; STOP_MARKET на BingX ждёт существующую позицию → 109420.
      // TP/SL к TRIGGER нельзя прикрепить — ставятся после входа на клиенте.
      const данные = await выставитьОрдер(режим, {
        symbol: символ,
        side: тело.сторона,
        positionSide: тело.позиция,
        type: "TRIGGER_MARKET",
        stopPrice,
        quantity,
        workingType: "CONTRACT_PRICE",
      });
      return NextResponse.json({ ок: true, ордер: данные });
    }
    if (действие === "tp" || действие === "sl") {
      const stopPrice = Number(тело.цена);
      const quantity = Number(тело.колво);
      if (!(stopPrice > 0)) {
        return NextResponse.json({ ошибка: "Нужна цена TP/SL" }, { status: 400 });
      }
      if (!(quantity > 0)) {
        return NextResponse.json({ ошибка: "Нужно количество позиции для TP/SL" }, { status: 400 });
      }
      const общие = {
        symbol: символ,
        side: тело.сторона,
        positionSide: тело.позиция,
        type: действие === "tp" ? "TAKE_PROFIT_MARKET" : "STOP_MARKET",
        stopPrice,
        quantity,
        workingType: "CONTRACT_PRICE",
      };
      const хедж = тело.позиция === "LONG" || тело.позиция === "SHORT";
      let данные;
      if (хедж) {
        данные = await выставитьОрдер(режим, общие);
      } else {
        try {
          данные = await выставитьОрдер(режим, { ...общие, closePosition: "true" });
        } catch (ошибка) {
          const текст = ошибка instanceof Error ? ошибка.message : "";
          if (!/109400|quantity or stopPrice|closePosition|cannot be used with quantity/i.test(текст)) throw ошибка;
          данные = await выставитьОрдер(режим, { ...общие, reduceOnly: "true" });
        }
      }
      return NextResponse.json({ ок: true, ордер: данные });
    }
    if (действие === "замена") {
      const тип = String(тело.тип ?? "LIMIT");
      const лимит = тип === "LIMIT";
      const tp = Number(тело.tp);
      const sl = Number(тело.sl);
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
        ...(tp > 0
          ? { takeProfit: { type: "TAKE_PROFIT_MARKET", stopPrice: tp, workingType: "CONTRACT_PRICE" } }
          : {}),
        ...(sl > 0 ? { stopLoss: { type: "STOP_MARKET", stopPrice: sl, workingType: "CONTRACT_PRICE" } } : {}),
      });
      return NextResponse.json({ ок: true, данные, ордер: данные });
    }
    if (действие === "отмена") {
      await отменитьОрдер(режим, символ, String(тело.id ?? ""));
      return NextResponse.json({ ок: true });
    }
    if (действие === "отменаВсе") {
      await отменитьВсеОрдера(режим, символ);
      return NextResponse.json({ ок: true });
    }
    if (действие === "закрыть") {
      const хедж = тело.позиция === "LONG" || тело.позиция === "SHORT";
      const база = {
        symbol: символ,
        side: тело.сторона,
        positionSide: тело.позиция,
        type: "MARKET",
        quantity: тело.колво,
        workingType: "CONTRACT_PRICE",
      };
      await выставитьОрдер(режим, хедж ? база : { ...база, reduceOnly: "true" });
      return NextResponse.json({ ок: true });
    }
    if (действие === "плечо") {
      await поставитьПлечо(режим, символ, Number(тело.плечо), String(тело.сторона ?? "BOTH"));
      return NextResponse.json({ ок: true });
    }
    return NextResponse.json({ ошибка: "Неизвестное действие" }, { status: 400 });
  } catch (ошибка) {
    const сообщение = ошибка instanceof Error ? ошибка.message : "Ошибка ордера";
    console.error(`[апи/торг] ${действие} ${символ}: ${сообщение}`);
    return NextResponse.json({ ошибка: сообщение }, { status: 502 });
  }
}
