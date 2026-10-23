import { NextRequest, NextResponse } from "next/server";
import { получитьСвечи, списокБессрочныхUsdt, type Свеча } from "@/библиотека/биржа";
import { нормализоватьПравило, прогнатьБектест, type БарБектеста, type ПравилоПробоя } from "../../бектест-логика";

export const dynamic = "force-dynamic";

const СИМВОЛ = /^[A-Z0-9]{2,15}-USDT$/;
const ТАЙМФРЕЙМЫ = new Set(["1m", "5m", "15m", "1h", "4h"]);
const ЧАСЫ = new Set([6, 12, 24, 72, 168]);
const МИНУТЫ: Record<string, number> = { "1m": 1, "5m": 5, "15m": 15, "1h": 60, "4h": 240 };

function правилоИз(запрос: NextRequest): Partial<ПравилоПробоя> {
  const q = запрос.nextUrl.searchParams;
  const число = (ключ: string) => {
    const сырое = q.get(ключ);
    if (сырое == null || сырое === "") return undefined;
    const n = Number(сырое);
    return Number.isFinite(n) ? n : undefined;
  };
  return {
    вершин: число("вершин"),
    окно: число("окно"),
    касаний: число("касаний"),
    допускAtr: число("допуск"),
    растяжение: число("растяжение"),
    дистанцияAtr: число("дистанция"),
    проколAtr: число("прокол"),
    телоAtr: число("тело"),
    телоПроцент: число("телоПроцент"),
    отрывПроцент: число("отрыв"),
    закрытиеAtr: число("закрытие"),
    удержание: число("удержание"),
    ходПроцент: число("ход"),
    ходОкно: число("ходОкно"),
    подход: число("подход"),
  };
}

export async function GET(запрос: NextRequest) {
  if (запрос.nextUrl.searchParams.get("список") === "1") {
    try {
      const символы = await списокБессрочныхUsdt();
      return NextResponse.json({ символы });
    } catch (ошибка) {
      const сообщение = ошибка instanceof Error ? ошибка.message : "Список монет не загрузился";
      return NextResponse.json({ ошибка: сообщение }, { status: 502 });
    }
  }
  const символ = (запрос.nextUrl.searchParams.get("символ") ?? "").toUpperCase();
  const таймфрейм = запрос.nextUrl.searchParams.get("таймфрейм") ?? "1m";
  const часы = Number(запрос.nextUrl.searchParams.get("часы") ?? 24);
  if (!СИМВОЛ.test(символ)) return NextResponse.json({ ошибка: "Такой монеты нет в списке" }, { status: 400 });
  if (!ТАЙМФРЕЙМЫ.has(таймфрейм)) return NextResponse.json({ ошибка: "Такой таймфрейм биржа не отдаёт" }, { status: 400 });
  if (!ЧАСЫ.has(часы)) return NextResponse.json({ ошибка: "Выберите период из списка" }, { status: 400 });

  const нужно = Math.min(5000, Math.ceil((часы * 60) / МИНУТЫ[таймфрейм]) + 220);
  try {
    const свечи = await скачать(символ, таймфрейм, нужно);
    if (свечи.length < 160) {
      return NextResponse.json({ ошибка: "Биржа вернула слишком мало свечей за этот период" }, { status: 502 });
    }
    const бары: БарБектеста[] = свечи.map((с) => ({
      время: с.время,
      open: с.открытие,
      high: с.максимум,
      low: с.минимум,
      close: с.закрытие,
    }));
    const показОт = Math.max(0, бары.length - (нужно - 220));
    const правило = нормализоватьПравило(правилоИз(запрос));
    const итог = прогнатьБектест(бары, показОт, правило, {
      пробой: запрос.nextUrl.searchParams.get("пробой") !== "0",
      закол: запрос.nextUrl.searchParams.get("закол") !== "0",
    });
    const окно = бары.slice(показОт);
    const кратко = запрос.nextUrl.searchParams.get("кратко") === "1";
    if (кратко) {
      return NextResponse.json({ символ, таймфрейм, часы, статистика: итог.статистика });
    }
    return NextResponse.json({
      символ,
      таймфрейм,
      часы,
      показОт,
      бары,
      свечи: окно.map((б) => ({
        время: б.время,
        открытие: б.open,
        максимум: б.high,
        минимум: б.low,
        закрытие: б.close,
      })),
      уровни: итог.уровни,
      отметки: итог.отметки,
      статистика: итог.статистика,
      правило,
    });
  } catch (ошибка) {
    const сообщение = ошибка instanceof Error ? ошибка.message : "Не удалось скачать свечи";
    return NextResponse.json({ ошибка: сообщение }, { status: 502 });
  }
}

async function скачать(символ: string, таймфрейм: string, нужно: number): Promise<Свеча[]> {
  const карта = new Map<number, Свеча>();
  let до: number | undefined;
  let пустых = 0;
  while (карта.size < нужно && пустых < 2) {
    const пачка = await получитьСвечи(символ, таймфрейм, 1000, до, true);
    if (!пачка.length) {
      пустых += 1;
      break;
    }
    const было = карта.size;
    let старейшее = Infinity;
    for (const свеча of пачка) {
      карта.set(свеча.время, свеча);
      if (свеча.время < старейшее) старейшее = свеча.время;
    }
    if (карта.size === было || !Number.isFinite(старейшее)) break;
    до = старейшее - 1;
    пустых = 0;
  }
  return [...карта.values()].sort((а, б) => а.время - б.время).slice(-нужно);
}
