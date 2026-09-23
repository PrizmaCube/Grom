import { NextRequest, NextResponse } from "next/server";
import { нормализоватьРежим, пингБиржи } from "@/библиотека/биржа";

export const dynamic = "force-dynamic";

export async function GET(запрос: NextRequest) {
  const режим = нормализоватьРежим(запрос.nextUrl.searchParams.get("режим"));
  try {
    const пинг = await пингБиржи(режим);
    return NextResponse.json({ пинг });
  } catch {
    // сеть мигает — не шумим 502, клиент покажет «—»
    return NextResponse.json({ пинг: null }, { status: 200 });
  }
}
