import { NextRequest, NextResponse } from "next/server";
import fs from "fs";
import path from "path";

export const dynamic = "force-dynamic";

const ФАЙЛЫ = {
  мозг: path.join(process.cwd(), "данные", "мозг.jsonl"),
  авто: path.join(process.cwd(), "данные", "авто.jsonl"),
} as const;
const МАКС_БАЙТ = 8 * 1024 * 1024;
const АРХИВОВ = 3;

function файлЗапроса(запрос: NextRequest): string {
  return запрос.nextUrl.searchParams.get("файл") === "авто" ? ФАЙЛЫ.авто : ФАЙЛЫ.мозг;
}

function ротацияЕслиНадо(файл: string) {
  try {
    if (!fs.existsSync(файл)) return;
    const стат = fs.statSync(файл);
    if (стат.size < МАКС_БАЙТ) return;
    // мозг.jsonl → мозг.1.jsonl → мозг.2.jsonl …: история разбора сделок не теряется при ротации.
    const архив = (н: number) => файл.replace(/\.jsonl$/, `.${н}.jsonl`);
    if (fs.existsSync(архив(АРХИВОВ))) fs.unlinkSync(архив(АРХИВОВ));
    for (let н = АРХИВОВ - 1; н >= 1; н--) {
      if (fs.existsSync(архив(н))) fs.renameSync(архив(н), архив(н + 1));
    }
    fs.renameSync(файл, архив(1));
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
    const файл = файлЗапроса(запрос);
    const папка = path.dirname(файл);
    if (!fs.existsSync(папка)) fs.mkdirSync(папка, { recursive: true });
    ротацияЕслиНадо(файл);
    fs.appendFileSync(файл, `${JSON.stringify(тело)}\n`, "utf8");
    return NextResponse.json({ ок: true });
  } catch (ошибка) {
    const сообщение = ошибка instanceof Error ? ошибка.message : "лог ошибка";
    return NextResponse.json({ ошибка: сообщение }, { status: 500 });
  }
}

export async function GET(запрос: NextRequest) {
  const лимит = Math.min(500, Math.max(1, Number(запрос.nextUrl.searchParams.get("лимит") ?? 80)));
  const файл = файлЗапроса(запрос);
  try {
    if (!fs.existsSync(файл)) return NextResponse.json({ строки: [] });
    const текст = fs.readFileSync(файл, "utf8");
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
