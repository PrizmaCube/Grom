import { NextRequest, NextResponse } from "next/server";
import { нормализоватьРежим, получитьПлотностиСтакана } from "@/библиотека/биржа";

const СИМВОЛ = /^[A-Z0-9]{2,15}-USDT$/;

export const dynamic = "force-dynamic";

export async function GET(запрос: NextRequest) {
  const символ = (запрос.nextUrl.searchParams.get("символ") ?? "").toUpperCase();
  if (!СИМВОЛ.test(символ)) {
    return NextResponse.json({ ошибка: "Неверный символ" }, { status: 400 });
  }
  try {
    // Плотности стакана той площадки, где стоят ордера.
    const режим = нормализоватьРежим(запрос.nextUrl.searchParams.get("режим"));
    const плотности = await получитьПлотностиСтакана(символ, 12, режим);
    return NextResponse.json({ символ, плотности });
  } catch (ошибка) {
    const сообщение = ошибка instanceof Error ? ошибка.message : "Ошибка стакана";
    console.error(`[апи/стакан] ${символ}: ${сообщение}`);
    return NextResponse.json({ ошибка: сообщение }, { status: 502 });
  }
}
