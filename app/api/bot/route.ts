import { NextRequest, NextResponse } from "next/server";
import { нормализоватьРежим, получитьБаланс, снимокСчёта } from "@/библиотека/биржа";
import { запроситьПереотбор, запуститьБота, остановитьБота, состояниеПроцесса } from "@/библиотека/процесс-бота";
import {
  НАСТРОЙКИ_БОТА,
  путиБота,
  владениеОтката,
  сводка,
  хвостФайла,
  читатьJson,
  читатьJsonl,
  type ЗакрытаяСделка,
  type СостояниеБота,
} from "@/бот/учёт";

export const dynamic = "force-dynamic";

const ЧАС = 3600;

export async function GET(запрос: NextRequest) {
  const режим = нормализоватьРежим(запрос.nextUrl.searchParams.get("режим"));
  const п = путиБота(режим);
  const состояние = читатьJson<СостояниеБота>(п.состояние, { монеты: {} });
  if (запрос.nextUrl.searchParams.get("владение") === "1") {
    return NextResponse.json(владениеОтката(состояние));
  }
  const сделки = читатьJsonl<ЗакрытаяСделка>(п.сделки, 2000).sort((а, б) => б.закрыта - а.закрыта);
  const журнал = читатьJsonl<Record<string, unknown>>(п.журнал, 200).reverse();
  const лог = хвостФайла(п.вывод, 150);
  const символы = [
    ...new Set([...(состояние.отбор?.монеты ?? []).map((м) => м.символ), ...Object.keys(состояние.монеты ?? {})]),
  ];

  const сейчасСвеча = Math.floor(Date.now() / 1000 / ЧАС) * ЧАС;
  let счёт: { позиции: { символ: string; колво: number }[]; ордера: { символ: string }[] } = { позиции: [], ордера: [] };
  let баланс: Awaited<ReturnType<typeof получитьБаланс>> | null = null;
  let ошибкаБиржи = "";
  const [снимокИтог, балансИтог] = await Promise.allSettled([
    символы.length ? снимокСчёта(режим, символы) : Promise.resolve({ позиции: [], ордера: [] }),
    получитьБаланс(режим),
  ]);
  if (снимокИтог.status === "fulfilled") счёт = снимокИтог.value;
  else ошибкаБиржи = снимокИтог.reason instanceof Error ? снимокИтог.reason.message : "биржа недоступна";
  if (балансИтог.status === "fulfilled") баланс = балансИтог.value;
  else if (!ошибкаБиржи) ошибкаБиржи = балансИтог.reason instanceof Error ? балансИтог.reason.message : "биржа недоступна";
  const тихо = /100410|лимит частоты/.test(ошибкаБиржи);
  const биржа = {
    баланс,
    позиции: счёт.позиции
      .filter((поз) => символы.includes(поз.символ) && Math.abs(поз.колво) > 0)
      .map((поз) => {
        const м = состояние.монеты?.[поз.символ];
        const прошло = м?.входСвеча ? Math.round((сейчасСвеча - м.входСвеча) / ЧАС) + 1 : null;
        return {
          ...поз,
          план: м?.план ?? null,
          свечей: прошло != null && прошло > 0 ? прошло : null,
          открытаМс: м?.открытаМс ?? null,
        };
      }),
    ордера: счёт.ордера.filter((о) => символы.includes(о.символ)),
    ошибка: ошибкаБиржи && !тихо ? ошибкаБиржи : undefined,
  };

  return NextResponse.json({
    режим,
    процесс: состояниеПроцесса(режим),
    настройки: НАСТРОЙКИ_БОТА,
    отбор: состояние.отбор ?? null,
    ждутИтога: состояние.ждутИтога ?? [],
    сделки: сделки.slice(0, 300),
    сводка: сводка(сделки),
    журнал,
    лог,
    биржа,
  });
}

export async function POST(запрос: NextRequest) {
  const режим = нормализоватьРежим(запрос.nextUrl.searchParams.get("режим"));
  const тело = (await запрос.json().catch(() => ({}))) as { действие?: string; подтверждение?: string };
  try {
    if (тело.действие === "старт") {
      if (режим === "live" && тело.подтверждение !== "LIVE") {
        return NextResponse.json({ ошибка: "Для реального счёта нужно подтверждение" }, { status: 400 });
      }
      return NextResponse.json({ процесс: запуститьБота(режим) });
    }
    if (тело.действие === "стоп") return NextResponse.json({ процесс: await остановитьБота(режим) });
    if (тело.действие === "переотбор") {
      if (!состояниеПроцесса(режим).работает) return NextResponse.json({ ошибка: "Откат не запущен" }, { status: 400 });
      запроситьПереотбор(режим);
      return NextResponse.json({ ок: true });
    }
    return NextResponse.json({ ошибка: "Неизвестное действие" }, { status: 400 });
  } catch (ошибка) {
    const сообщение = ошибка instanceof Error ? ошибка.message : "Ошибка";
    console.error(`[апи/бот] ${тело.действие}: ${сообщение}`);
    return NextResponse.json({ ошибка: сообщение }, { status: 500 });
  }
}
