import { NextRequest, NextResponse } from "next/server";
import { историяСделок, итогPnlСчёта, нормализоватьРежим } from "@/библиотека/биржа";
import { демоИтог, демоСделки } from "@/библиотека/демо-счёт";

const СИМВОЛ = /^[A-Z0-9]{2,15}-USDT$/;

export const dynamic = "force-dynamic";

export async function GET(запрос: NextRequest) {
  const режим = нормализоватьРежим(запрос.nextUrl.searchParams.get("режим"));
  const срочно = запрос.nextUrl.searchParams.get("срочно") === "1";
  const нуженИтог = запрос.nextUrl.searchParams.get("итог") === "1";
  // Demo: своя статистика кошелька. Real: история и PnL — с биржи.
  if (режим === "demo") {
    return NextResponse.json(нуженИтог ? { итог: демоИтог() } : { сделки: демоСделки() });
  }
  if (нуженИтог) {
    try {
      const итог = await итогPnlСчёта(режим, срочно);
      return NextResponse.json({ итог });
    } catch (ошибка) {
      const сообщение = ошибка instanceof Error ? ошибка.message : "Нет итога PnL";
      console.error(`[апи/история] итог: ${сообщение}`);
      return NextResponse.json({ ошибка: сообщение, итог: null }, { status: 502 });
    }
  }
  const символы = (запрос.nextUrl.searchParams.get("символы") ?? "")
    .split(",")
    .map((с) => с.trim().toUpperCase())
    .filter((с) => СИМВОЛ.test(с));
  try {
    const сделки = await историяСделок(режим, символы, срочно);
    return NextResponse.json({ сделки });
  } catch (ошибка) {
    const сообщение = ошибка instanceof Error ? ошибка.message : "Нет истории";
    console.error(`[апи/история] ${сообщение}`);
    return NextResponse.json({ ошибка: сообщение, сделки: [] }, { status: 502 });
  }
}
