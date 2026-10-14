import { NextResponse } from "next/server";
import { пингБиржи } from "@/библиотека/биржа";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const пинг = await пингБиржи();
    return NextResponse.json({ пинг });
  } catch {
    // сеть мигает — не шумим 502, клиент покажет «—»
    return NextResponse.json({ пинг: null }, { status: 200 });
  }
}
