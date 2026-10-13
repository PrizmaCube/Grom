import { NextRequest, NextResponse } from "next/server";
import { нормализоватьРежим, нормализоватьТаймфрейм, получитьСвечи } from "@/библиотека/биржа";

const СИМВОЛ = /^[A-Z0-9]{2,15}-USDT$/;

export const dynamic = "force-dynamic";

export async function GET(запрос: NextRequest) {
  const параметры = запрос.nextUrl.searchParams;
  const символ = (параметры.get("символ") ?? "BTC-USDT").toUpperCase();
  if (!СИМВОЛ.test(символ)) {
    return NextResponse.json({ ошибка: "Неверный символ" }, { status: 400 });
  }
  const таймфрейм = нормализоватьТаймфрейм(параметры.get("таймфрейм"));
  // График — с той площадки, где исполняются ордера: demo — свечи VST, real — реального рынка.
  const режим = нормализоватьРежим(параметры.get("режим"));
  const лимит = Number(параметры.get("лимит") ?? 500);
  const до = Number(параметры.get("до") ?? 0);
  const срочно = параметры.get("срочно") === "1";
  try {
    const свечи = await получитьСвечи(режим, символ, таймфрейм, лимит, до || undefined, срочно);
    const обрезанные = до ? свечи.filter((с) => с.время < до) : свечи;
    return NextResponse.json({
      символ,
      таймфрейм,
      естьЕщё: обрезанные.length >= Math.min(лимит, 100),
      свечи: обрезанные,
    });
  } catch (ошибка) {
    const сообщение = ошибка instanceof Error ? ошибка.message : "Ошибка свечей";
    console.error(`[апи/свечи] ${сообщение}`);
    return NextResponse.json({ ошибка: сообщение }, { status: 502 });
  }
}
