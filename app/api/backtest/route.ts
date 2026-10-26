/**
 * Бэктест — то же ядро и тот же стратегия.json, что у бота. Свечи 1m BingX (кеш на диске).
 * `правка` — необязательные изменения конфига для исследований; без неё считается ровно боевой конфиг.
 */
import { NextRequest, NextResponse } from "next/server";
import { конфигСтратегии, минимумБаров, сПравкой } from "@/ядро/конфиг";
import { бектест } from "@/ядро/движок";
import { МИНУТА, type Бар } from "@/ядро/ряд";
import type { Спека } from "@/ядро/стратегия";
import { историяМонеты, спекаДляЯдра } from "@/бот/история";
import { монетыТопа } from "@/бот/вселенная";
import { бектестМоментума } from "@/бот/моментум-бектест";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;

const СИМВОЛ = /^[A-Z0-9]{2,20}-USDT$/;

export async function GET(запрос: NextRequest) {
  const п = запрос.nextUrl.searchParams;
  const база = конфигСтратегии();
  let к = база;
  const правкаТекст = п.get("правка");
  if (правкаТекст) {
    let правка: unknown;
    try {
      правка = JSON.parse(правкаТекст);
    } catch {
      return NextResponse.json({ ошибка: "правка: не JSON" }, { status: 400 });
    }
    const р = сПравкой(база, правка);
    if (р.ошибки.length) return NextResponse.json({ ошибка: р.ошибки.join("; ") }, { status: 400 });
    к = р.конфиг;
  }
  if ((п.get("стратегия") ?? к.стратегия) === "моментум") {
    try {
      const дн = Math.min(3650, Math.max(30, Number(п.get("дней")) || 365));
      return NextResponse.json({ стратегия: "моментум", конфиг: к, боевой: !правкаТекст, ...бектестМоментума(к, дн) });
    } catch (e) {
      return NextResponse.json({ ошибка: e instanceof Error ? e.message : String(e) }, { status: 400 });
    }
  }
  const дней = Math.min(60, Math.max(1, Number(п.get("дней")) || 7));
  const заданные = (п.get("символы") ?? "").split(",").map((с) => с.trim().toUpperCase()).filter((с) => СИМВОЛ.test(с));
  const символы = заданные.length ? заданные : await монетыТопа(к.монет);
  if (!символы.length) return NextResponse.json({ ошибка: "нет монет" }, { status: 400 });
  const график = п.get("график") ?? символы[0];

  const до = Math.floor(Date.now() / МИНУТА) * МИНУТА;
  const от = до - дней * 24 * 60 * МИНУТА;
  const прогрев = от - минимумБаров(к) * МИНУТА;
  const история: Record<string, Бар[]> = {};
  const спеки: Record<string, Спека> = {};
  const ошибки: string[] = [];
  for (const символ of символы) {
    try {
      история[символ] = await историяМонеты(символ, прогрев, до);
      спеки[символ] = await спекаДляЯдра(символ);
    } catch (e) {
      ошибки.push(`${символ}: ${e instanceof Error ? e.message : e}`);
    }
  }
  const р = бектест(история, к, спеки, от);
  const бары = (история[график] ?? []).filter((б) => б.t >= от);
  return NextResponse.json({
    конфиг: к,
    боевой: !правкаТекст,
    от: р.от,
    до: р.до,
    дней,
    символы: р.символы,
    хеш: р.хеш,
    точность: р.точность,
    сделки: р.сделки,
    сигналы: р.сигналы,
    списокСделок: р.списокСделок,
    журнал: р.журнал.filter((з) => з.символ === график),
    график: { символ: график, бары },
    ошибки,
  });
}
