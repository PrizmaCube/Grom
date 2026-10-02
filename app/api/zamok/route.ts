import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/**
 * Какая вкладка ведёт автовход — на сервере, общее для всех браузеров
 * (localStorage у Chrome и встроенного браузера свой, и обе вкладки открывали сделки).
 */
const ЖИВЁТ_МС = 7_000;
const глоб = globalThis as unknown as { __ведущаяВкладка?: { id: string; t: number } };

export async function GET(запрос: NextRequest) {
  const id = (запрос.nextUrl.searchParams.get("id") ?? "").slice(0, 40);
  if (!id) return NextResponse.json({ ведущая: false });
  const сейчас = Date.now();
  const запись = глоб.__ведущаяВкладка;
  if (!запись || запись.id === id || сейчас - запись.t > ЖИВЁТ_МС) {
    глоб.__ведущаяВкладка = { id, t: сейчас };
    return NextResponse.json({ ведущая: true });
  }
  return NextResponse.json({ ведущая: false });
}

/** Вкладку закрыли (sendBeacon шлёт POST) — место свободно сразу, без ожидания таймаута. */
export async function POST(запрос: NextRequest) {
  const id = запрос.nextUrl.searchParams.get("id") ?? "";
  if (глоб.__ведущаяВкладка?.id === id) глоб.__ведущаяВкладка = undefined;
  return NextResponse.json({ ок: true });
}
