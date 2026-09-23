import { NextRequest, NextResponse } from "next/server";
import {
  нормализоватьРежим,
  отобратьРынок,
  прочитатьСохранённыйТоп,
  сохранитьТоп,
  топНужноОбновить,
} from "@/библиотека/биржа";
import { навеситьИконки, навеситьИконкиСразу } from "@/библиотека/иконки";

export const dynamic = "force-dynamic";

function отдать(пакет: { монеты: { символ: string; иконка?: string }[] }) {
  const монеты = навеситьИконкиСразу(пакет.монеты);
  void навеситьИконки(монеты);
  return NextResponse.json({ ...пакет, монеты });
}

export async function GET(запрос: NextRequest) {
  const режим = нормализоватьРежим(запрос.nextUrl.searchParams.get("режим"));
  const сохранённый = прочитатьСохранённыйТоп();
  const пора = топНужноОбновить(сохранённый);

  if (сохранённый && !пора) {
    return отдать(сохранённый);
  }

  try {
    const данные = await отобратьРынок(режим);
    const пакет = сохранитьТоп(данные);
    return отдать(пакет);
  } catch (ошибка) {
    const сообщение = ошибка instanceof Error ? ошибка.message : "Ошибка отбора рынка";
    console.error(`[апи/рынок] ${сообщение}`);
    if (сохранённый) return отдать(сохранённый);
    return NextResponse.json({ ошибка: сообщение }, { status: 502 });
  }
}
