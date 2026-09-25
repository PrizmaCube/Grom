import { NextRequest, NextResponse } from "next/server";
import fs from "fs";
import path from "path";

export const dynamic = "force-dynamic";

const ФАЙЛ = path.join(process.cwd(), "данные", "мозг.jsonl");
const МАКС_БАЙТ = 4 * 1024 * 1024;

function ротацияЕслиНадо() {
  try {
    if (!fs.existsSync(ФАЙЛ)) return;
    const стат = fs.statSync(ФАЙЛ);
    if (стат.size < МАКС_БАЙТ) return;
    const текст = fs.readFileSync(ФАЙЛ, "utf8");
    const строки = текст.split("\n").filter(Boolean);
    const хвост = строки.slice(-Math.floor(строки.length / 2));
    fs.writeFileSync(ФАЙЛ, хвост.join("\n") + "\n", "utf8");
  } catch {
    /* ignore */
  }
}

export async function POST(запрос: NextRequest) {
  try {
    const тело = await запрос.json();
    if (!тело || typeof тело !== "object") {
      return NextResponse.json({ ошибка: "пустой лог" }, { status: 400 });
    }
    const папка = path.dirname(ФАЙЛ);
    if (!fs.existsSync(папка)) fs.mkdirSync(папка, { recursive: true });
    ротацияЕслиНадо();
    fs.appendFileSync(ФАЙЛ, `${JSON.stringify(тело)}\n`, "utf8");
    return NextResponse.json({ ок: true });
  } catch (ошибка) {
    const сообщение = ошибка instanceof Error ? ошибка.message : "лог ошибка";
    return NextResponse.json({ ошибка: сообщение }, { status: 500 });
  }
}

export async function GET(запрос: NextRequest) {
  const лимит = Math.min(500, Math.max(1, Number(запрос.nextUrl.searchParams.get("лимит") ?? 80)));
  try {
    if (!fs.existsSync(ФАЙЛ)) return NextResponse.json({ строки: [] });
    const текст = fs.readFileSync(ФАЙЛ, "utf8");
    const строки = текст
      .split("\n")
      .filter(Boolean)
      .slice(-лимит)
      .map((с) => {
        try {
          return JSON.parse(с);
        } catch {
          return null;
        }
      })
      .filter(Boolean);
    return NextResponse.json({ строки });
  } catch (ошибка) {
    const сообщение = ошибка instanceof Error ? ошибка.message : "чтение лога";
    return NextResponse.json({ ошибка: сообщение }, { status: 500 });
  }
}
