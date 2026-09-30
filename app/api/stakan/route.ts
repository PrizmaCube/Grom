import { NextRequest, NextResponse } from "next/server";
import { получитьПлотностиСтакана } from "@/библиотека/биржа";

const СИМВОЛ = /^[A-Z0-9]{2,15}-USDT$/;

export const dynamic = "force-dynamic";

export async function GET(запрос: NextRequest) {
  const символ = (запрос.nextUrl.searchParams.get("символ") ?? "").toUpperCase();
  if (!СИМВОЛ.test(символ)) {
    return NextResponse.json({ ошибка: "Неверный символ" }, { status: 400 });
  }
  try {
    // Плотности только реального стакана: в demo стакан заполнен искусственной ликвидностью.
    const плотности = await получитьПлотностиСтакана(символ, 12, "live");
    return NextResponse.json({ символ, плотности });
  } catch (ошибка) {
    const сообщение = ошибка instanceof Error ? ошибка.message : "Ошибка стакана";
    console.error(`[апи/стакан] ${символ}: ${сообщение}`);
    return NextResponse.json({ ошибка: сообщение }, { status: 502 });
  }
}
