import { NextRequest, NextResponse } from "next/server";
import { нормализоватьРежим, пингБиржи } from "@/библиотека/биржа";

export const dynamic = "force-dynamic";

export async function GET(запрос: NextRequest) {
  const режим = нормализоватьРежим(запрос.nextUrl.searchParams.get("режим"));
  try {
    const пинг = await пингБиржи(режим);
    return NextResponse.json({ пинг });
  } catch (ошибка) {
    const сообщение = ошибка instanceof Error ? ошибка.message : "нет пинга";
    return NextResponse.json({ ошибка: сообщение, пинг: null }, { status: 502 });
  }
}
