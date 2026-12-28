import { NextRequest, NextResponse } from "next/server";
import { журналБота, сброситьDemo, снимокБота, задатьРежим, type РежимБота } from "@/бот/бот";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(запрос: NextRequest) {
  const журнал = запрос.nextUrl.searchParams.get("журнал");
  if (журнал === "demo" || журнал === "live") return NextResponse.json({ журнал: журналБота(журнал, 2000) });
  return NextResponse.json(снимокБота());
}

export async function POST(запрос: NextRequest) {
  const тело = (await запрос.json().catch(() => ({}))) as { режим?: string; действие?: string; подтверждение?: string };
  if (тело.действие === "сброс-demo") {
    сброситьDemo();
    return NextResponse.json({ ок: true });
  }
  const режим = тело.режим as РежимБота;
  if (режим !== "выкл" && режим !== "demo" && режим !== "live") return NextResponse.json({ ошибка: "режим: выкл | demo | live" }, { status: 400 });
  // Реальные деньги — только с явным подтверждением из интерфейса.
  if (режим === "live" && тело.подтверждение !== "LIVE") return NextResponse.json({ ошибка: "нужно подтверждение LIVE" }, { status: 400 });
  try {
    задатьРежим(режим);
  } catch (e) {
    return NextResponse.json({ ошибка: e instanceof Error ? e.message : String(e) }, { status: 400 });
  }
  return NextResponse.json({ ок: true, ...снимокБота() });
}
