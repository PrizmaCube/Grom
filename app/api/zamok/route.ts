import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/**
 * Какая вкладка ведёт автовход — на сервере, общее для всех браузеров
 * (localStorage у Chrome и встроенного браузера свой, и обе вкладки открывали сделки).
 */
const ЖИВЁТ_МС = 7_000;
const глоб = globalThis as unknown as { __ведущаяВкладка?: { id: string; t: number; фокус: boolean } };

export async function GET(запрос: NextRequest) {
  const id = (запрос.nextUrl.searchParams.get("id") ?? "").slice(0, 40);
  if (!id) return NextResponse.json({ ведущая: false });
  const забрать = запрос.nextUrl.searchParams.get("забрать") === "1";
  const сейчас = Date.now();
  const запись = глоб.__ведущаяВкладка;
  const свободен = !запись || запись.id === id || сейчас - запись.t > ЖИВЁТ_МС;
  // Фоновая вкладка замок не держит: та, на которую смотрят, забирает его сразу.
  const фонУступил = Boolean(запись && запись.id !== id && забрать && !запись.фокус);
  if (свободен || фонУступил) {
    глоб.__ведущаяВкладка = { id, t: сейчас, фокус: забрать };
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
