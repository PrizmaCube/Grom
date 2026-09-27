import { promises as fs } from "fs";
import path from "path";
import { NextRequest, NextResponse } from "next/server";
import {
  нормализоватьРежим,
  получитьБаланс,
  получитьКлючПотока,
  продлитьКлючПотока,
} from "@/библиотека/биржа";

export const dynamic = "force-dynamic";

type СнимокБаланса = Awaited<ReturnType<typeof получитьБаланс>> & { время: number };

/** Последний удачный баланс: при паузе биржи (100410) показываем его, а не нули. */
const ФАЙЛ = path.join(process.cwd(), "данные", "баланс.json");
const последний = new Map<string, СнимокБаланса>();
let прочитан = false;

async function прочитатьДиск() {
  if (прочитан) return;
  прочитан = true;
  try {
    const сырой = JSON.parse(await fs.readFile(ФАЙЛ, "utf8")) as Record<string, СнимокБаланса>;
    for (const [режим, снимок] of Object.entries(сырой)) последний.set(режим, снимок);
  } catch {
    /* файла ещё нет */
  }
}

async function записатьДиск() {
  try {
    await fs.mkdir(path.dirname(ФАЙЛ), { recursive: true });
    await fs.writeFile(ФАЙЛ, JSON.stringify(Object.fromEntries(последний)), "utf8");
  } catch {
    /* не критично */
  }
}

export async function GET(запрос: NextRequest) {
  const режим = нормализоватьРежим(запрос.nextUrl.searchParams.get("режим"));
  await прочитатьДиск();
  try {
    const данные = await получитьБаланс(режим);
    последний.set(режим, { ...данные, время: Date.now() });
    void записатьДиск();
    return NextResponse.json(данные);
  } catch (ошибка) {
    const сообщение = ошибка instanceof Error ? ошибка.message : "Ошибка баланса";
    console.error(`[апи/баланс] ${сообщение}`);
    const запас = последний.get(режим);
    if (запас) {
      return NextResponse.json({ ...запас, устарело: true, причина: сообщение });
    }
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
