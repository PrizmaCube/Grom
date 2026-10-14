import { promises as fs } from "fs";
import path from "path";
import { NextRequest, NextResponse } from "next/server";
import {
  нормализоватьРежим,
  получитьБаланс,
  получитьКлючПотока,
  продлитьКлючПотока,
} from "@/библиотека/биржа";
import { ДЕМО_СТАРТ_USDT, демоБаланс, демоУстановитьБаланс } from "@/библиотека/демо-счёт";

export const dynamic = "force-dynamic";

type СнимокБаланса = Awaited<ReturnType<typeof получитьБаланс>> & { время: number };

/** Ключ потока demo-счёта: события идут из своего кошелька, а не от биржи. */
const КЛЮЧ_ДЕМО = "demo";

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
  if (режим === "demo") return NextResponse.json(демоБаланс());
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
  if (режим === "demo") return NextResponse.json({ listenKey: КЛЮЧ_ДЕМО });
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
  if (режим === "demo") return NextResponse.json({ ок: true });
  try {
    await продлитьКлючПотока(режим, тело.listenKey);
    return NextResponse.json({ ок: true });
  } catch (ошибка) {
    const сообщение = ошибка instanceof Error ? ошибка.message : "Не продлён listenKey";
    console.error(`[апи/баланс] продление: ${сообщение}`);
    return NextResponse.json({ ошибка: сообщение }, { status: 502 });
  }
}

/** Баланс demo-кошелька: { баланс, сброс }. Real-счёт так не меняется. */
export async function PATCH(запрос: NextRequest) {
  const режим = нормализоватьРежим(запрос.nextUrl.searchParams.get("режим"));
  if (режим !== "demo") return NextResponse.json({ ошибка: "Баланс меняется только у demo-счёта" }, { status: 400 });
  const тело = (await запрос.json().catch(() => ({}))) as { баланс?: unknown; сброс?: unknown };
  try {
    const баланс = тело.баланс == null ? ДЕМО_СТАРТ_USDT : Number(тело.баланс);
    return NextResponse.json(демоУстановитьБаланс(баланс, тело.сброс === true));
  } catch (ошибка) {
    return NextResponse.json({ ошибка: ошибка instanceof Error ? ошибка.message : "Баланс не изменён" }, { status: 400 });
  }
}
