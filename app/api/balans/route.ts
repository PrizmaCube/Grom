import { NextRequest, NextResponse } from "next/server";
import {
  нормализоватьРежим,
  получитьБаланс,
  получитьКлючПотока,
  продлитьКлючПотока,
} from "@/библиотека/биржа";

export const dynamic = "force-dynamic";

export async function GET(запрос: NextRequest) {
  const режим = нормализоватьРежим(запрос.nextUrl.searchParams.get("режим"));
  try {
    const данные = await получитьБаланс(режим);
    console.log(`[апи/баланс] ${режим} эквити=${данные.эквити} USDT`);
    return NextResponse.json(данные);
  } catch (ошибка) {
    const сообщение = ошибка instanceof Error ? ошибка.message : "Ошибка баланса";
    console.error(`[апи/баланс] ${сообщение}`);
    return NextResponse.json({ ошибка: сообщение, режим, баланс: 0, эквити: 0, доступно: 0, нереализовано: 0 }, { status: 200 });
  }
}

export async function POST(запрос: NextRequest) {
  const режим = нормализоватьРежим(запрос.nextUrl.searchParams.get("режим"));
  try {
    const ключ = await получитьКлючПотока(режим);
    return NextResponse.json(ключ);
  } catch (ошибка) {
    const сообщение = ошибка instanceof Error ? ошибка.message : "Нет listenKey";
    console.error(`[апи/баланс] ключ потока: ${сообщение}`);
    return NextResponse.json({ ошибка: сообщение }, { status: 502 });
  }
}

export async function PUT(запрос: NextRequest) {
  const режим = нормализоватьРежим(запрос.nextUrl.searchParams.get("режим"));
  const тело = (await запрос.json().catch(() => ({}))) as { listenKey?: string };
  if (!тело.listenKey) {
    return NextResponse.json({ ошибка: "Нет listenKey" }, { status: 400 });
  }
  try {
    await продлитьКлючПотока(режим, тело.listenKey);
    return NextResponse.json({ ок: true });
  } catch (ошибка) {
    const сообщение = ошибка instanceof Error ? ошибка.message : "Не продлён listenKey";
    console.error(`[апи/баланс] продление: ${сообщение}`);
    return NextResponse.json({ ошибка: сообщение }, { status: 502 });
  }
}
