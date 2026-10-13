"use client";

import { useCallback, useEffect, useRef, useState, type PointerEvent as PointerEventReact, type RefObject } from "react";
import { защитаДляПозиции, type КартинаПробоя, type ПланВхода } from "./картина";
import { НАКЛОНОВ_НА_ГРАФИКЕ, ОКНО_МОЗГА, думать, мозгВедёт, подключитьМозг } from "./мозг";
import { выбратьРабочийУровень, ценаРабочегоУровня } from "./рабочий-уровень";
import { среднийХод } from "./уровни";
import {
  выполнитьАвтовход,
  дописатьЗащиту,
  биржаНаПаузе,
  паузаБиржиОсталось,
  учестьЛимитБиржи,
  текстПаузыБиржи,
  начатьСрочныйЗапрос,
  кончитьСрочныйЗапрос,
  снятьЛишниеЗащиты,
  загрузитьАвтовход,
  задатьАвтовход,
  подписатьсяНаАвтовход,
  запомнитьРучнуюЛимитку,
  отметитьРучнойВход,
  ручнойВход,
  давностьРучногоВхода,
  забытьРучнойВход,
  АВТО_ДОЛЯ_БАЛАНСА,
  АВТО_ПЛЕЧО,
  АВТО_МАКС_ПОЗИЦИЙ,
} from "./автовход";
import { ПЛОТНОСТЕЙ_НА_ГРАФИКЕ, плотностиУЛинии } from "@/библиотека/стакан";
import { ЛинейкаГрафика } from "./линейка";
import { РисованиеУровня } from "./уровень-руками";
import { безСнятых, ордерСнят, отметитьСнятыми } from "./ордера-учёт";
import { войтиГоризонтально, сенсорныйЭкран } from "./полный-экран";
import { круглаяЦена } from "@/библиотека/круглые";
import { СтаканТерминала, type ЛинияСтакана, type РаскладкаСтакана } from "./стакан-терминала";

const РАСКЛАДКИ: { значение: РаскладкаСтакана; подпись: string }[] = [
  { значение: "справа", подпись: "стакан справа" },
  { значение: "слева", подпись: "стакан слева" },
  { значение: "снизу", подпись: "стакан снизу" },
  { значение: "сверху", подпись: "стакан сверху" },
  { значение: "скрыт", подпись: "без стакана" },
];
const КЛЮЧ_РАСКЛАДКИ = "терминал-стакан";
/** Красным — только то, что требует внимания; остальное — справка, гаснет сама. */
const ПЛОХОЙ_СТАТУС = /100410|10120|ошибк|не прош|не принял|не встал|нельзя|недоступ|нет |больше доступн|пауз|отказ|уже исполн|должен быть|выше|ниже|пройден|не хватает|увеличьте|failed|error|position to close/i;
const СЕКУНД_ТФ: Record<string, number> = { "1m": 60, "5m": 300, "15m": 900 };

/** Автовход Digash — общая логика в ./автовход.ts */

type Режим = "demo" | "live";
type Таймфрейм = "1m" | "5m" | "15m";
type СерияСвечей = import("lightweight-charts").ISeriesApi<"Candlestick">;
type СерияОбъёма = import("lightweight-charts").ISeriesApi<"Histogram">;
type ЛинияЦены = import("lightweight-charts").IPriceLine;
type UTC = import("lightweight-charts").UTCTimestamp;

type Свеча = {
  время: number;
  открытие: number;
  максимум: number;
  минимум: number;
  закрытие: number;
  объём: number;
};

type ЖивойБар = { time: UTC; open: number; high: number; low: number; close: number; volume: number };

export type МонетаТерминала = {
  символ: string;
  цена: number;
  изменение24ч: number;
  оборотUsdt: number;
  волатильность: number;
  сделки24ч: number;
  корреляцияBtc: number;
  иконка?: string;
};

export type ОрдерТерминала = {
  id: string;
  символ: string;
  сторона: "BUY" | "SELL";
  позиция: string;
  тип: string;
  цена: number;
  стоп: number;
  tp?: number;
  sl?: number;
  колво: number;
  статус: string;
  /** reduceOnly — лимитка закрывает позицию (это TP), а не открывает. */
  закрытие?: boolean;
};

export type ПозицияТерминала = {
  символ: string;
  сторона: string;
  колво: number;
  средняя: number;
  pnl: number;
  плечо: number;
  ликвидация: number;
  tp?: number;
  sl?: number;
};

export type СобытиеСчёта = {
  n: number;
  e: string;
  ордер?: ОрдерТерминала;
  позиции?: ПозицияТерминала[];
};

type Спека = {
  шагЦены: number;
  шагКолва: number;
  точностьЦены: number;
  точностьКолва: number;
  минКолво: number;
  минUsdt: number;
};

const ТАЙМФРЕЙМЫ: Таймфрейм[] = ["1m", "5m", "15m"];
const СМЕЩЕНИЕ_ЕКБ = 5 * 60 * 60 * 1000;
const ШАГ_МС: Record<Таймфрейм, number> = { "1m": 60_000, "5m": 300_000, "15m": 900_000 };
const ОТСТУП_СПРАВА = 18;
const ПОРОГ_PX = 28;
type ШагКликов = "вход" | "tp" | "sl";

type РольЛинии = "лимит" | "tp" | "sl" | "стоп";
/** Что тянем: ордер, линию плана или TP/SL, прикреплённый к лимитке (вложен — id лимитки). */
type Тяга = { id: string; роль: РольЛинии; цена: number; план?: boolean; вложен?: string; старт: number };

/** Ключ линии на графике: TP/SL позиции рисуются одной линией «защита-…», к ней и привязана тяга. */
function ключЛинииТяги(т: { id: string; роль: РольЛинии; план?: boolean; вложен?: string }): string {
  if (т.план) return т.id;
  if (т.вложен) return `влож-${т.роль}-${т.вложен}`;
  if (т.роль === "tp" || т.роль === "sl") return `защита-${т.роль}`;
  return `ord-${т.id}`;
}

/** У LIMIT (вход или лимитка-тейк) цена в `цена`, у стоп-ордеров — в `стоп`. */
const ПОЛЕ_ЦЕНЫ = (ордер: { тип: string }) => (ордер.тип.toUpperCase() === "LIMIT" ? "цена" : "стоп");
const ДЕРЖАТЬ_ЦЕНУ_МС = 20_000;

/**
 * Подставляет цену, которую трейдер только что выставил перетаскиванием: снимок биржи
 * может ещё секунды отдавать старую — линия не должна прыгать назад.
 * Ключ карты — `${id}|${поле}`; запись живёт ДЕРЖАТЬ_ЦЕНУ_МС.
 */
function сПравками(список: ОрдерТерминала[], ждём: Map<string, { значение: number; до: number }>): ОрдерТерминала[] {
  if (!ждём.size) return список;
  const сейчас = Date.now();
  let изменён = false;
  const итог = список.map((о) => {
    let с = о;
    for (const поле of ["цена", "стоп", "tp", "sl"] as const) {
      const ключ = `${о.id}|${поле}`;
      const з = ждём.get(ключ);
      if (!з) continue;
      if (сейчас > з.до) {
        ждём.delete(ключ);
        continue;
      }
      if (Number(с[поле] ?? 0) === з.значение) continue;
      с = { ...с, [поле]: з.значение };
      изменён = true;
    }
    return с;
  });
  return изменён ? итог : список;
}
const ПОДПИСЬ_ШАГА: Record<ШагКликов, string> = { вход: "лимитка", tp: "tp", sl: "sl" };

function остатокДоСвечи(тф: Таймфрейм, сейчас = Date.now()): number {
  const шаг = ШАГ_МС[тф];
  return шаг - (сейчас % шаг);
}

function форматТаймераСвечи(мс: number): string {
  const сек = Math.max(0, Math.ceil(мс / 1000));
  const ч = Math.floor(сек / 3600);
  const м = Math.floor((сек % 3600) / 60);
  const с = сек % 60;
  const п = (n: number) => String(n).padStart(2, "0");
  if (ч > 0) return `${ч}:${п(м)}:${п(с)}`;
  return `${м}:${п(с)}`;
}

function форматПлотности(значение: number): string {
  if (!Number.isFinite(значение) || значение <= 0) return "—";
  const абс = Math.abs(значение);
  if (абс >= 1_000_000) {
    const n = абс >= 10_000_000 ? (значение / 1_000_000).toFixed(0) : (значение / 1_000_000).toFixed(1);
    return `${n.replace(/\.0$/, "")}M`;
  }
  if (абс >= 10_000) return `${Math.round(значение / 1_000)}K`;
  if (абс >= 1_000) return `${(значение / 1_000).toFixed(1).replace(/\.0$/, "")}K`;
  return `${Math.round(значение)}`;
}

function базаЗа12Часов(бары: { time: number; close: number }[]): number | null {
  if (бары.length < 2) return null;
  const цель = бары[бары.length - 1].time - 12 * 60 * 60;
  if (бары[0].time > цель + 20 * 60) return null;
  let база = бары[0].close;
  for (const б of бары) {
    if (б.time > цель) break;
    база = б.close;
  }
  return база > 0 ? база : null;
}

function форматЧисла(значение: number): string {
  if (!Number.isFinite(значение)) return "—";
  const абс = Math.abs(значение);
  if (абс >= 1_000_000) return `${(значение / 1_000_000).toFixed(2)}M`;
  if (абс >= 1_000) return `${(значение / 1_000).toFixed(2)}K`;
  return значение.toFixed(абс >= 100 ? 0 : абс >= 1 ? 2 : 4);
}

function форматЦены(значение: number): string {
  if (!Number.isFinite(значение) || значение === 0) return "—";
  if (значение >= 1000) return значение.toFixed(2);
  if (значение >= 1) return значение.toFixed(4);
  return значение.toFixed(6);
}

function форматPnl(значение: number): string {
  const знак = значение > 0 ? "+" : "";
  return `${знак}${значение.toFixed(2)}`;
}

function цветИзм(значение: number): string {
  if (значение > 0) return "text-emerald-400";
  if (значение < 0) return "text-rose-400";
  return "text-slate-400";
}

function екбМетка(секунды: number): string {
  const дата = new Date(секунды * 1000 + СМЕЩЕНИЕ_ЕКБ);
  const п = (n: number) => String(n).padStart(2, "0");
  return `${п(дата.getUTCHours())}:${п(дата.getUTCMinutes())}`;
}

function точностьЦены(цена: number): { precision: number; minMove: number } {
  if (цена >= 100) return { precision: 2, minMove: 0.01 };
  if (цена >= 1) return { precision: 4, minMove: 0.0001 };
  return { precision: 6, minMove: 0.000001 };
}

function какМс(время: number): number {
  if (!Number.isFinite(время) || время <= 0) return Date.now();
  return время < 10_000_000_000 ? время * 1000 : время;
}

function ключПлана(символ: string) {
  return `торг-план:${символ}`;
}

export function читатьПлан(символ: string): { tp: number; sl: number } {
  try {
    const сырой = window.localStorage.getItem(ключПлана(символ));
    if (!сырой) return { tp: 0, sl: 0 };
    const з = JSON.parse(сырой) as { tp?: number; sl?: number };
    return { tp: Number(з.tp) > 0 ? Number(з.tp) : 0, sl: Number(з.sl) > 0 ? Number(з.sl) : 0 };
  } catch {
    return { tp: 0, sl: 0 };
  }
}

export function писатьПлан(символ: string, tp: number, sl: number) {
  const ключ = ключПлана(символ);
  if (!(tp > 0) && !(sl > 0)) {
    window.localStorage.removeItem(ключ);
    return;
  }
  window.localStorage.setItem(ключ, JSON.stringify({ tp: tp > 0 ? tp : 0, sl: sl > 0 ? sl : 0 }));
}

function ключВида(символ: string, тф: string) {
  return `вид-графика:${символ}:${тф}`;
}

function читатьВид(символ: string, тф: string): { spacing: number; позиция: number } | null {
  try {
    const сырой = window.localStorage.getItem(ключВида(символ, тф));
    if (!сырой) return null;
    const з = JSON.parse(сырой) as { spacing: number; позиция: number };
    if (!Number.isFinite(з.spacing) || !Number.isFinite(з.позиция)) return null;
    return з;
  } catch {
    return null;
  }
}

function писатьВид(символ: string, тф: string, вид: { spacing: number; позиция: number }) {
  window.localStorage.setItem(ключВида(символ, тф), JSON.stringify(вид));
}

type БарУровня = { time: UTC; open: number; high: number; low: number; close: number };


export function рольОрдера(
  ордер: { тип: string; сторона?: string; позиция?: string; закрытие?: boolean },
  сторонаПозиции?: string
): "лимит" | "tp" | "sl" | "стоп" | "другое" {
  const т = ордер.тип.toUpperCase();
  if (т.includes("TAKE_PROFIT") || т === "TP" || т === "TAKE_PROFIT_MARKET" || т === "TAKE_PROFIT_LIMIT") return "tp";
  if (т === "LIMIT") {
    // Тейк — обычная лимитка в стакане на закрытие: reduceOnly или закрывающая сторона хедж-позиции.
    const сторона = (ордер.сторона ?? "").toUpperCase();
    const позиция = (ордер.позиция ?? "").toUpperCase();
    if (ордер.закрытие) return "tp";
    if (позиция === "LONG" && сторона === "SELL") return "tp";
    if (позиция === "SHORT" && сторона === "BUY") return "tp";
    return "лимит";
  }
  if (т === "TRIGGER_MARKET" || т === "TRIGGER_LIMIT" || т === "TRIGGER") return "стоп";
  if (т.includes("STOP") || т === "SL" || т === "STOP_MARKET" || т === "STOP_LOSS" || т === "STOP_LOSS_MARKET") {
    if (ордер.закрытие) return "sl";
    const сторона = (ордер.сторона ?? "").toUpperCase();
    const позиция = (ордер.позиция ?? "").toUpperCase();
    const открытая = (сторонаПозиции ?? "").toUpperCase();
    if (позиция.includes("LONG") && сторона === "BUY") return "стоп";
    if (позиция.includes("SHORT") && сторона === "SELL") return "стоп";
    if (!позиция || позиция.includes("BOTH")) {
      if (открытая.includes("SHORT") && сторона === "SELL") return "стоп";
      if (открытая.includes("LONG") && сторона === "BUY") return "стоп";
      if (!открытая) return "стоп";
    }
    return "sl";
  }
  return "другое";
}

/** Ордер только закрывает позицию: reduceOnly/closePosition или закрывающая сторона хедж-позиции. */
export function закрывающийОрдер(ордер: { сторона?: string; позиция?: string; закрытие?: boolean }): boolean {
  if (ордер.закрытие) return true;
  const сторона = (ордер.сторона ?? "").toUpperCase();
  const позиция = (ордер.позиция ?? "").toUpperCase();
  return (позиция === "LONG" && сторона === "SELL") || (позиция === "SHORT" && сторона === "BUY");
}

export function ценаОрдера(ордер: ОрдерТерминала): number {
  return ордер.тип.toUpperCase() === "LIMIT" ? ордер.цена : ордер.стоп || ордер.цена;
}

/** Одна линия тейка и одна стопа. Лишние ордера — на снятие, чтобы на графике не копились пары. */
export function однаЗащита(
  позиция: { сторона?: string; tp?: number; sl?: number } | null,
  ордера: ОрдерТерминала[],
  цена: number
): { tp: number; sl: number; лишние: string[] } {
  // Оставляем самый новый ордер (id BingX растут со временем): это последнее решение,
  // в т.ч. во время перестановки, когда новый уже стоит, а старый ещё снимается.
  const числоId = (id: string) => (/^\d+$/.test(id) ? id.replace(/^0+/, "") : "");
  const новее = (а: ОрдерТерминала, б: ОрдерТерминала) => {
    const ча = числоId(а.id);
    const чб = числоId(б.id);
    if (ча !== чб) {
      if (ча.length !== чб.length) return чб.length - ча.length;
      return ча > чб ? -1 : 1;
    }
    return Math.abs(ценаОрдера(а) - цена) - Math.abs(ценаОрдера(б) - цена);
  };
  const выбрать = (роль: "tp" | "sl", сПозиции: number) => {
    const свои = ордера.filter((о) => рольОрдера(о, позиция?.сторона) === роль && ценаОрдера(о) > 0);
    if (!свои.length) return { цена: сПозиции > 0 ? сПозиции : 0, лишние: [] as string[] };
    const порядок = [...свои].sort(новее);
    return { цена: ценаОрдера(порядок[0]), лишние: порядок.slice(1).map((о) => о.id).filter((id) => /^\d+$/.test(id)) };
  };
  const tp = выбрать("tp", позиция?.tp ?? 0);
  const sl = выбрать("sl", позиция?.sl ?? 0);
  return { tp: tp.цена, sl: sl.цена, лишние: [...tp.лишние, ...sl.лишние] };
}

/** Цена входа: позиция → pending entry → запас (текущая цена). */
function базаВхода(позиции: ПозицияТерминала[], ордера: ОрдерТерминала[], запас = 0): number {
  const п = позиции[0];
  if (п && п.средняя > 0) return п.средняя;
  const сторонаПоз = п?.сторона;
  for (const о of ордера) {
    const роль = рольОрдера(о, сторонаПоз);
    if (роль !== "лимит" && роль !== "стоп") continue;
    const цена = ценаОрдера(о);
    if (цена > 0) return цена;
  }
  return запас > 0 ? запас : 0;
}

function pctОтВхода(база: number, цель: number): string {
  if (!(база > 0) || !(цель > 0)) return "";
  const pct = ((цель - база) / база) * 100;
  const знак = pct > 0 ? "+" : "";
  const текст = Math.abs(pct) >= 10 ? pct.toFixed(1) : Math.abs(pct) >= 1 ? pct.toFixed(2) : pct.toFixed(3);
  return `${знак}${текст}%`;
}

function подписьTpSl(вид: "tp" | "sl", цена: number, база: number): string {
  const имя = вид === "tp" ? "TP" : "SL";
  const pct = pctОтВхода(база, цена);
  return pct ? `${имя} ${форматЦены(цена)} ${pct}` : `${имя} ${форматЦены(цена)}`;
}

function живойСтатус(статус: string): boolean {
  const с = статус.toUpperCase();
  return с === "NEW" || с === "PARTIALLY_FILLED" || с === "PENDING" || с === "LIVE" || с === "" || с === "UNTRIGGERED" || с === "NOT_TRIGGERED";
}

function кШагу(значение: number, шаг: number, как: (x: number) => number): number {
  if (!(шаг > 0) || !Number.isFinite(значение)) return значение;
  const n = как(значение / шаг + (как === Math.floor ? 1e-9 : как === Math.ceil ? -1e-9 : 0));
  const точность = Math.max(0, Math.min(12, Math.round(-Math.log10(шаг))));
  return Number((n * шаг).toFixed(точность));
}

function округлить(значение: number, шаг: number): number {
  return кШагу(значение, шаг, Math.round);
}

function округлитьВниз(значение: number, шаг: number): number {
  return кШагу(значение, шаг, Math.floor);
}

function округлитьВверх(значение: number, шаг: number): number {
  return кШагу(значение, шаг, Math.ceil);
}

function pnlПозиции(п: ПозицияТерминала, цена: number): number {
  const лонг = п.колво > 0 && !/SHORT/i.test(п.сторона);
  if (п.колво && п.средняя && цена && Math.abs(цена - п.средняя) > Math.max(п.средняя, 1) * 1e-8) {
    return лонг ? (цена - п.средняя) * Math.abs(п.колво) : (п.средняя - цена) * Math.abs(п.колво);
  }
  return п.pnl;
}

function маржа(п: ПозицияТерминала): number {
  const плечо = п.плечо > 0 ? п.плечо : 1;
  return (Math.abs(п.колво) * п.средняя) / плечо;
}

export function Терминал({
  монета,
  режим,
  таймфрейм,
  onТаймфрейм,
  onСерия,
  onЗакрыть,
  событиеСчёта,
  счётПозиции,
  счётОрдера,
  стартСвечи = [],
  стартОбъём = [],
  плотности = [],
  доступноUsdt = 0,
  чужой = false,
  onСчётМонеты,
}: {
  монета: МонетаТерминала;
  режим: Режим;
  таймфрейм: Таймфрейм;
  onТаймфрейм: (тф: Таймфрейм) => void;
  onСерия: (символ: string, свечи: СерияСвечей | null, объём: СерияОбъёма | null, бар: ЖивойБар | null, ключ?: string) => void;
  onЗакрыть: () => void;
  событиеСчёта: СобытиеСчёта | null;
  счётПозиции?: ПозицияТерминала[];
  счётОрдера?: ОрдерТерминала[];
  стартСвечи?: { time: number; open: number; high: number; low: number; close: number }[];
  стартОбъём?: { time: number; value: number; color?: string }[];
  плотности?: { цена: number; объёмUsdt: number }[];
  /** Доступный USDT счёта — для автовхода 10% × плечо. */
  доступноUsdt?: number;
  /** Монету ведёт Откат: не показываем его позицию и не ставим свои ордера сами. */
  чужой?: boolean;
  /** Свежий снимок монеты с биржи — сетка и шапка видят позицию, даже если общий список её пропустил. */
  onСчётМонеты?: (символ: string, позиции: ПозицияТерминала[], ордера: ОрдерТерминала[]) => void;
}) {
  const чужойRef = useRef(чужой);
  чужойRef.current = чужой;
  const onСчётМонетыRef = useRef(onСчётМонеты);
  onСчётМонетыRef.current = onСчётМонеты;
  const холст = useRef<HTMLDivElement>(null);
  const chartRef = useRef<import("lightweight-charts").IChartApi | null>(null);
  const свечиRef = useRef<СерияСвечей | null>(null);
  const линииRef = useRef<Map<string, ЛинияЦены>>(new Map());
  const ордераRef = useRef<ОрдерТерминала[]>([]);
  const позицииRef = useRef<ПозицияТерминала[]>([]);
  const спекаRef = useRef<Спека>({ шагЦены: 0, шагКолва: 0, точностьЦены: 4, точностьКолва: 4, минКолво: 0, минUsdt: 0 });
  const dualRef = useRef(false);
  const объемRef = useRef(10);
  const плечоRef = useRef(10);
  const плечоНаБирже = useRef("");
  const входRef = useRef<"LONG" | "SHORT">("LONG");
  const планTpRef = useRef(0);
  const планSlRef = useRef(0);
  const планШлём = useRef(false);
  /** Ключ tp|sl после неудачи автопостановки — не долбим BingX в цикле. */
  const планОтказКлюч = useRef("");
  const планПопытки = useRef(new Map<string, number>());
  const [планTp, setПланTp] = useState(0);
  const [планSl, setПланSl] = useState(0);
  const ценаRef = useRef(монета.цена);
  const тянемRef = useRef<Тяга | null>(null);
  /** Новая цена после перестановки держится, пока биржа (REST/WS) не отдаст её сама. */
  const ждёмЦену = useRef(new Map<string, { значение: number; до: number }>());
  const пропускКлика = useRef(false);
  const шагКликовRef = useRef<ШагКликов>("вход");
  const меткаКурсораRef = useRef<HTMLDivElement | null>(null);
  const правкаRef = useRef(false);
  const занятоЗамены = useRef(false);
  const ждатьЗамену = useRef<(() => Promise<void>) | null>(null);
  /** Старый id → новый после cancelReplace, чтобы очередь не слала уже снятый ордер. */
  const живыеIdЗамены = useRef(new Map<string, string>());
  const времяЗамены = useRef(new Map<string, number>());

  const показатьЛиквRef = useRef<() => void>(() => {});
  const пересчитатьМасштабRef = useRef<() => void>(() => {});
  const [ордера, setОрдера] = useState<ОрдерТерминала[]>([]);
  const [позиции, setПозиции] = useState<ПозицияТерминала[]>([]);
  const [плечо, setПлечо] = useState(10);
  const [вход, setВход] = useState<"LONG" | "SHORT">("LONG");
  const входВыбран = useRef(false);
  const [dual, setDual] = useState(false);
  /** Маржа сделки в USDT; позиция = маржа × плечо. */
  const [объем, setОбъем] = useState(10);
  const [объемВвод, setОбъемВвод] = useState("10");
  const [плечоВвод, setПлечоВвод] = useState("10");
  const плечоЗадано = useRef(false);
  const [ошибка, setОшибка] = useState("");
  /** Тик повтора: защита, сорвавшаяся на паузе BingX, перепроверяется сразу после неё. */
  const [повторЗащиты, setПовторЗащиты] = useState(0);
  const послеПаузы = useRef<(() => void)[]>([]);
  const таймерПаузы = useRef(0);
  const отложитьДоКонцаПаузы = useCallback((сброс: () => void) => {
    const мс = паузаБиржиОсталось();
    if (!(мс > 0)) return;
    послеПаузы.current.push(сброс);
    window.clearTimeout(таймерПаузы.current);
    таймерПаузы.current = window.setTimeout(() => {
      const список = послеПаузы.current;
      послеПаузы.current = [];
      for (const сброс of список) сброс();
      setПовторЗащиты((n) => n + 1);
    }, мс + 1500);
  }, []);
  useEffect(() => () => window.clearTimeout(таймерПаузы.current), []);
  useEffect(() => {
    if (!ошибка || ПЛОХОЙ_СТАТУС.test(ошибка)) return;
    const таймер = window.setTimeout(() => setОшибка((сейчас) => (сейчас === ошибка ? "" : сейчас)), 8_000);
    return () => window.clearTimeout(таймер);
  }, [ошибка]);
  const [занято, setЗанято] = useState(false);
  const [картина, setКартина] = useState<КартинаПробоя | null>(null);
  const [база12, setБаза12] = useState<number | null>(null);
  const [остатокСвечи, setОстатокСвечи] = useState(() => остатокДоСвечи(таймфрейм));
  const [автовход, setАвтовход] = useState(false);
  const [автоСтатус, setАвтоСтатус] = useState("");
  const [раскладка, setРаскладка] = useState<РаскладкаСтакана>("справа");
  const [линейка, setЛинейка] = useState(false);
  const [рисунок, setРисунок] = useState(false);
  const уровниПерерисовать = useRef<(() => void) | null>(null);
  /** Узкое окно с мышью: сбоку стакану места нет — показываем снизу. */
  const [узкий, setУзкий] = useState(false);
  /** Телефон/планшет пальцем: стакан справа, прячется кнопкой; вертикально — просим повернуть. */
  const [сенсор, setСенсор] = useState(false);
  const [стаканСкрыт, setСтаканСкрыт] = useState(false);
  useEffect(() => {
    const запрос = window.matchMedia("(max-width: 639px)");
    const обновить = () => {
      setУзкий(запрос.matches);
      setСенсор(сенсорныйЭкран());
    };
    обновить();
    запрос.addEventListener("change", обновить);
    window.addEventListener("orientationchange", обновить);
    window.addEventListener("resize", обновить);
    setСтаканСкрыт(window.localStorage.getItem(`${КЛЮЧ_РАСКЛАДКИ}-моб-скрыт`) === "1");
    return () => {
      запрос.removeEventListener("change", обновить);
      window.removeEventListener("orientationchange", обновить);
      window.removeEventListener("resize", обновить);
    };
  }, []);
  const вид: РаскладкаСтакана = сенсор
    ? стаканСкрыт
      ? "скрыт"
      : "справа"
    : узкий && (раскладка === "справа" || раскладка === "слева")
      ? "снизу"
      : раскладка;
  const переключитьСтаканМоб = () => {
    setСтаканСкрыт((был) => {
      window.localStorage.setItem(`${КЛЮЧ_РАСКЛАДКИ}-моб-скрыт`, был ? "0" : "1");
      return !был;
    });
  };
  /** Ширина стакана сбоку и высота сверху/снизу, px — тянется за край. */
  const [размерСтакана, setРазмерСтакана] = useState({ бок: 340, низ: 260 });
  const рабочаяRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Терминал всегда открывается со стаканом справа от графика: курсор и цены идут одной линией.
    // Другая раскладка — только на время этого открытия.
    window.localStorage.removeItem(КЛЮЧ_РАСКЛАДКИ);
    try {
      const размер = JSON.parse(window.localStorage.getItem(`${КЛЮЧ_РАСКЛАДКИ}-размер`) ?? "null") as { бок?: number; низ?: number } | null;
      if (размер) setРазмерСтакана((б) => ({ бок: Number(размер.бок) || б.бок, низ: Number(размер.низ) || б.низ }));
    } catch {
      /* битый ключ */
    }
  }, []);
  const тянутьКрай = (e: PointerEventReact<HTMLDivElement>) => {
    const узел = рабочаяRef.current;
    if (!узел || e.button !== 0) return;
    e.preventDefault();
    const сбоку = вид === "справа" || вид === "слева";
    const знак = вид === "справа" || вид === "снизу" ? -1 : 1;
    const старт = сбоку ? e.clientX : e.clientY;
    const было = сбоку ? размерСтакана.бок : размерСтакана.низ;
    const рамка = узел.getBoundingClientRect();
    const максимум = (сбоку ? рамка.width : рамка.height) - 160;
    let итог = размерСтакана;
    const ход = (ev: PointerEvent) => {
      const сдвиг = ((сбоку ? ev.clientX : ev.clientY) - старт) * знак;
      const значение = Math.round(Math.max(сбоку ? 200 : 120, Math.min(максимум, было + сдвиг)));
      итог = сбоку ? { ...размерСтакана, бок: значение } : { ...размерСтакана, низ: значение };
      setРазмерСтакана(итог);
    };
    const конец = () => {
      window.removeEventListener("pointermove", ход);
      window.removeEventListener("pointerup", конец);
      document.body.style.cursor = "";
      window.localStorage.setItem(`${КЛЮЧ_РАСКЛАДКИ}-размер`, JSON.stringify(итог));
    };
    document.body.style.cursor = сбоку ? "col-resize" : "row-resize";
    window.addEventListener("pointermove", ход);
    window.addEventListener("pointerup", конец);
  };
  /** Что нарисовано на графике — стакан повторяет те же цены. */
  const уровниГрафика = useRef<ЛинияСтакана[]>([]);
  const плотностиГрафика = useRef<ЛинияСтакана[]>([]);
  const линииСтакана = useRef<() => ЛинияСтакана[]>(() => {
    const линии = [...уровниГрафика.current, ...плотностиГрафика.current];
    const п = позицииRef.current[0];
    if (п?.средняя > 0) линии.push({ цена: п.средняя, цвет: "#e2e8f0", подпись: "вход", толщина: 1.5 });
    if ((п?.tp ?? 0) > 0) линии.push({ цена: п!.tp!, цвет: "#22c55e", подпись: "TP", толщина: 1.5 });
    if ((п?.sl ?? 0) > 0) линии.push({ цена: п!.sl!, цвет: "#f43f5e", подпись: "SL", толщина: 1.5 });
    for (const о of ордераRef.current) {
      const роль = рольОрдера(о, п?.сторона);
      const цена = ценаОрдера(о);
      if (!(цена > 0)) continue;
      if (роль === "tp") линии.push({ цена, цвет: "#22c55e", подпись: "TP", толщина: 1.5 });
      else if (роль === "sl") линии.push({ цена, цвет: "#f43f5e", подпись: "SL", толщина: 1.5 });
      else if (роль === "стоп") линии.push({ цена, цвет: "#f59e0b", подпись: "стоп", толщина: 1.5 });
      else линии.push({ цена, цвет: "#60a5fa", подпись: о.сторона === "BUY" ? "buy" : "sell", толщина: 1.5 });
      if ((роль === "лимит" || роль === "стоп") && (о.tp ?? 0) > 0) линии.push({ цена: о.tp!, цвет: "#22c55e", подпись: "TP", толщина: 1.5 });
      if ((роль === "лимит" || роль === "стоп") && (о.sl ?? 0) > 0) линии.push({ цена: о.sl!, цвет: "#f43f5e", подпись: "SL", толщина: 1.5 });
    }
    if (планTpRef.current > 0) линии.push({ цена: планTpRef.current, цвет: "rgba(34,197,94,0.7)", подпись: "TP план", пунктир: true });
    if (планSlRef.current > 0) линии.push({ цена: планSlRef.current, цвет: "rgba(244,63,94,0.7)", подпись: "SL план", пунктир: true });
    return линии;
  });
  const шкалаСтакана = useRef<((цена: number) => number | null) | null>((цена: number) => {
    const y = свечиRef.current?.priceToCoordinate(цена);
    return y == null ? null : Number(y);
  });
  /** Цена под крестиком графика — стакан рисует ту же горизонталь. */
  const курсорСтакана = useRef<number | null>(null);
  const кадрСтакана = useRef<(() => void) | null>(null);
  const плотностиRef = useRef(плотности);
  const нарисоватьПлотностиRef = useRef<((п?: { цена: number; объёмUsdt: number }[]) => void) | null>(null);
  const доступноRef = useRef(доступноUsdt);
  const автовходВклRef = useRef(false);
  const автовходШлём = useRef(false);
  const автовходКлюч = useRef("");
  const автовходВремя = useRef(0);
  const имя = монета.символ.replace("-USDT", "");
  const изм12 = база12 && монета.цена > 0 ? ((монета.цена - база12) / база12) * 100 : null;
  const позиция = позиции[0] ?? null;

  if (!правкаRef.current && !тянемRef.current) ордераRef.current = сПравками(ордера, ждёмЦену.current);
  позицииRef.current = позиции;
  dualRef.current = dual;
  объемRef.current = объем;
  плечоRef.current = плечо;
  входRef.current = вход;
  плотностиRef.current = плотности;
  ценаRef.current = монета.цена;
  доступноRef.current = доступноUsdt;
  автовходВклRef.current = автовход;

  const сохранитьПлан = useCallback(
    (tp: number, sl: number) => {
      планTpRef.current = tp;
      планSlRef.current = sl;
      setПланTp(tp);
      setПланSl(sl);
      писатьПлан(монета.символ, tp, sl);
      // Смена плана — можно снова пробовать автопостановку.
      планОтказКлюч.current = "";
    },
    [монета.символ]
  );

  /** BingX сверяет TP/SL с текущей ценой (не только со средней). */
  const проверкаTpSlРынок = useCallback((вид: "tp" | "sl", цена: number, лонг: boolean) => {
    const рынок = ценаRef.current;
    if (!(рынок > 0) || !(цена > 0)) return "";
    if (вид === "tp") {
      if (лонг && !(цена > рынок)) return `TP ${форматЦены(цена)} выше текущей ${форматЦены(рынок)}`;
      if (!лонг && !(цена < рынок)) return `TP ${форматЦены(цена)} ниже текущей ${форматЦены(рынок)} (уже пройден)`;
    } else {
      if (лонг && !(цена < рынок)) return `SL ${форматЦены(цена)} ниже текущей ${форматЦены(рынок)}`;
      if (!лонг && !(цена > рынок)) return `SL ${форматЦены(цена)} выше текущей ${форматЦены(рынок)} (уже пройден)`;
    }
    return "";
  }, []);

  const проверитьПерестановку = useCallback(
    (роль: "лимит" | "tp" | "sl" | "стоп", цена: number, сторона: "BUY" | "SELL") => {
      const рынок = ценаRef.current;
      const шаг = спекаRef.current.шагЦены || 0;
      const зазор = шаг > 0 ? шаг : рынок * 0.0001;
      if (роль === "стоп") {
        if (!(рынок > 0)) return "";
        if (сторона === "BUY" && !(цена > рынок + зазор * 0.4)) return `Stop Buy выше текущей ${форматЦены(рынок)}`;
        if (сторона === "SELL" && !(цена < рынок - зазор * 0.4)) return `Stop Sell ниже текущей ${форматЦены(рынок)}`;
      }
      if (роль === "tp" || роль === "sl") {
        const п = позицииRef.current[0];
        const лонг = п ? п.колво > 0 && !/SHORT/i.test(п.сторона) : сторона === "BUY";
        return проверкаTpSlРынок(роль, цена, лонг);
      }
      return "";
    },
    [проверкаTpSlРынок]
  );

  const ключСерии = `${монета.символ}#т`;

  const снимокДебаунс = useRef(0);
  const ошибкаСнимка = useRef("");
  const свежиеОрдера = useRef(new Map<string, number>());
  const снимокВполёте = useRef(false);

  const снимок = useCallback(async () => {
    if (снимокВполёте.current) return;
    снимокВполёте.current = true;
    try {
      const ответ = await fetch(`/api/torg?режим=${режим}&символ=${монета.символ}`, { cache: "no-store" });
      const json = await ответ.json();
      if (json.ошибка) throw new Error(json.ошибка);
      const пришли = чужойRef.current
        ? []
        : безСнятых((json.ордера as ОрдерТерминала[]) ?? []).filter((о) => живойСтатус(о.статус) && о.символ === монета.символ);
      const живые = пришли.map((о) => {
        const был = ордераRef.current.find((x) => x.id === о.id);
        return {
          ...о,
          tp: (о.tp ?? 0) > 0 ? о.tp : был?.tp,
          sl: (о.sl ?? 0) > 0 ? о.sl : был?.sl,
          ...(о.закрытие || был?.закрытие ? { закрытие: true } : {}),
        };
      });
      const поз = чужойRef.current
        ? []
        : ((json.позиции as ПозицияТерминала[]) ?? []).filter((п) => п.колво && п.символ === монета.символ);
      // Только что переставленный/поставленный ордер REST может ещё не видеть — не теряем его.
      setОрдера((прошлые) => {
        const сейчас = Date.now();
        const свои = прошлые.filter(
          (о) =>
            !живые.some((б) => б.id === о.id) &&
            !ордерСнят(о.id) &&
            (о.id.startsWith("черновик-") || сейчас - (свежиеОрдера.current.get(о.id) ?? 0) < 15_000)
        );
        return свои.length ? [...живые, ...свои] : живые;
      });
      setПозиции(поз);
      if (!чужойRef.current) onСчётМонетыRef.current?.(монета.символ, поз, живые);
      setDual(Boolean(json.dual));
      const плечоБиржи = Math.round(Number(json.плечо));
      if (!плечоЗадано.current && плечоБиржи >= 1 && плечоБиржи <= 125) {
        плечоЗадано.current = true;
        плечоRef.current = плечоБиржи;
        setПлечо(плечоБиржи);
        setПлечоВвод(String(плечоБиржи));
        плечоНаБирже.current = `${монета.символ}:${плечоБиржи}:${json.dual ? "LONG" : "BOTH"}`;
      }
      if (json.спека) спекаRef.current = json.спека as Спека;
      // Стираем только свою прошлую ошибку снимка — сообщения о TP/SL и ордерах остаются.
      if (ошибкаСнимка.current) {
        const была = ошибкаСнимка.current;
        ошибкаСнимка.current = "";
        setОшибка((сейчас) => (сейчас === была ? "" : сейчас));
      }
    } catch (e) {
      const сообщение = e instanceof Error ? e.message : "Нет снимка счёта";
      // 100410 — не затираем рабочий экран красной полосой, WS уже держит ордера/позиции.
      if (/100410|109429|лимит частоты/i.test(сообщение)) return;
      ошибкаСнимка.current = сообщение;
      setОшибка(сообщение);
    } finally {
      снимокВполёте.current = false;
    }
  }, [режим, монета.символ]);

  const запроситьСнимок = useCallback(
    (сразу = false) => {
      window.clearTimeout(снимокДебаунс.current);
      if (сразу) {
        void снимок();
        return;
      }
      снимокДебаунс.current = window.setTimeout(() => void снимок(), 450);
    },
    [снимок]
  );

  useEffect(() => {
    if (тянемRef.current) return;
    if (!счётПозиции) return;
    setПозиции((прошлые) =>
      счётПозиции
        .filter((п) => п.колво && п.символ === монета.символ)
        .map((п) => {
          const был = прошлые.find((б) => б.сторона === п.сторона);
          return {
            ...п,
            ликвидация: п.ликвидация > 0 ? п.ликвидация : (был?.ликвидация ?? 0),
            tp: (п.tp ?? 0) > 0 ? п.tp : был?.tp,
            sl: (п.sl ?? 0) > 0 ? п.sl : был?.sl,
          };
        })
    );
  }, [счётПозиции, монета.символ]);

  useEffect(() => {
    if (тянемRef.current || правкаRef.current) return;
    if (счётОрдера) {
      setОрдера((прошлые) => {
        const с_биржи = безСнятых(счётОрдера)
          .filter((о) => живойСтатус(о.статус) && о.символ === монета.символ)
          .map((о) => {
            const был = прошлые.find((x) => x.id === о.id);
            return {
              ...о,
              tp: (о.tp ?? 0) > 0 ? о.tp : был?.tp,
              sl: (о.sl ?? 0) > 0 ? о.sl : был?.sl,
              ...(о.закрытие || был?.закрытие ? { закрытие: true } : {}),
            };
          });
        // Черновик и только что принятый ордер: список дашборда о них ещё не знает (ждёт WS).
        const сейчас = Date.now();
        const свои = прошлые.filter(
          (о) =>
            !с_биржи.some((б) => б.id === о.id) &&
            !ордерСнят(о.id) &&
            (о.id.startsWith("черновик-") || сейчас - (свежиеОрдера.current.get(о.id) ?? 0) < 15_000)
        );
        return свои.length ? [...с_биржи, ...свои] : с_биржи;
      });
    }
  }, [счётОрдера, монета.символ]);

  useEffect(() => {
    void снимок();
    const сохранёнОбъем = Number(window.localStorage.getItem("торг-объем"));
    if (сохранёнОбъем > 0) {
      setОбъем(сохранёнОбъем);
      setОбъемВвод(String(сохранёнОбъем));
    }
    // Плечо — своё у каждой монеты: сохранённое пользователем, иначе с биржи (из снимка), иначе 10.
    const сохранёнПлечо = Math.round(Number(window.localStorage.getItem(`торг-плечо:${монета.символ}`)));
    const стартПлечо = сохранёнПлечо >= 1 && сохранёнПлечо <= 125 ? сохранёнПлечо : 10;
    плечоЗадано.current = сохранёнПлечо >= 1;
    setПлечо(стартПлечо);
    setПлечоВвод(String(стартПлечо));
    плечоRef.current = стартПлечо;
    const план = читатьПлан(монета.символ);
    планTpRef.current = план.tp;
    планSlRef.current = план.sl;
    setПланTp(план.tp);
    setПланSl(план.sl);
    планОтказКлюч.current = "";
    планШлём.current = false;
    return () => window.clearTimeout(снимокДебаунс.current);
  }, [снимок, монета.символ]);

  useEffect(() => {
    window.localStorage.setItem("торг-объем", String(объем));
  }, [объем]);

  useEffect(() => {
    const тик = () => setОстатокСвечи(остатокДоСвечи(таймфрейм));
    тик();
    const id = window.setInterval(тик, 250);
    return () => window.clearInterval(id);
  }, [таймфрейм]);

  useEffect(() => {
    if (!чужой) return;
    setПозиции([]);
    setОрдера([]);
  }, [чужой]);

  useEffect(() => {
    if (!событиеСчёта || чужойRef.current) return;
    const ордер = событиеСчёта.ордер;
    if (ордер && ордер.символ === монета.символ && !(живойСтатус(ордер.статус) && ордерСнят(ордер.id))) {
      const был = ордераRef.current.find((о) => о.id === ордер.id);
      setОрдера((прошлые) => {
        const прежний = прошлые.find((о) => о.id === ордер.id) ?? был;
        const без = прошлые.filter((о) => о.id !== ордер.id);
        const свежий = {
          ...ордер,
          tp: (ордер.tp ?? 0) > 0 ? ордер.tp : прежний?.tp,
          sl: (ордер.sl ?? 0) > 0 ? ордер.sl : прежний?.sl,
          ...(ордер.закрытие || прежний?.закрытие ? { закрытие: true } : {}),
        };
        return живойСтатус(ордер.статус) ? [...без, свежий] : без;
      });
      if (/FILL/i.test(ордер.статус)) {
        const tp = (ордер.tp ?? 0) > 0 ? Number(ордер.tp) : (был?.tp ?? 0);
        const sl = (ордер.sl ?? 0) > 0 ? Number(ордер.sl) : (был?.sl ?? 0);
        if (tp > 0 || sl > 0) {
          сохранитьПлан(tp > 0 ? tp : планTpRef.current, sl > 0 ? sl : планSlRef.current);
        }
        запроситьСнимок();
      }
    }
    if (событиеСчёта.позиции) {
      const свои = событиеСчёта.позиции.filter((п) => п.символ === монета.символ);
      if (свои.length || событиеСчёта.e === "ACCOUNT_UPDATE") {
        setПозиции((прошлые) => {
          if (!свои.length && событиеСчёта.позиции!.some((п) => п.символ === монета.символ && !п.колво)) return [];
          if (!свои.length) return прошлые;
          const прочие = прошлые.filter((п) => !свои.some((с) => с.сторона === п.сторона));
          // В WS-событии позиции нет ликвидации (и часто TP/SL) — берём из прошлого снимка.
          const слитые = свои
            .filter((п) => п.колво)
            .map((п) => {
              const был = прошлые.find((б) => б.сторона === п.сторона);
              return {
                ...п,
                ликвидация: п.ликвидация > 0 ? п.ликвидация : (был?.ликвидация ?? 0),
                tp: (п.tp ?? 0) > 0 ? п.tp : был?.tp,
                sl: (п.sl ?? 0) > 0 ? п.sl : был?.sl,
              };
            });
          if (слитые.some((п) => !(п.ликвидация > 0))) запроситьСнимок();
          return [...прочие, ...слитые];
        });
      }
    }
  }, [событиеСчёта, монета.символ, запроситьСнимок, сохранитьПлан]);

  useEffect(() => {
    const наКлавишу = (e: KeyboardEvent) => {
      if (e.key === "Escape") onЗакрыть();
    };
    window.addEventListener("keydown", наКлавишу);
    return () => window.removeEventListener("keydown", наКлавишу);
  }, [onЗакрыть]);

  const действие = useCallback(
    async (тело: Record<string, unknown>, тихий = false) => {
      if (биржаНаПаузе()) {
        if (!тихий) setОшибка(текстПаузыБиржи());
        return undefined;
      }
      if (!тихий) setЗанято(true);
      начатьСрочныйЗапрос();
      try {
        const ответ = await fetch(`/api/torg?режим=${режим}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ символ: монета.символ, ...тело }),
        });
        const json = await ответ.json();
        if (json.ошибка) throw new Error(json.ошибка);
        setОшибка("");
        return json;
      } catch (e) {
        const сообщение = e instanceof Error ? e.message : "Ошибка ордера";
        if (учестьЛимитБиржи(сообщение)) setОшибка(текстПаузыБиржи() || "биржа на паузе");
        else if (/109400/i.test(сообщение)) setОшибка("биржа не приняла цену — стоп/TP/SL должны быть по нужную сторону от рынка");
        else if (!тихий) setОшибка(сообщение);
        return undefined;
      } finally {
        кончитьСрочныйЗапрос();
        if (!тихий) setЗанято(false);
      }
    },
    [режим, монета.символ]
  );

  /** После исполнения лимитки BingX ещё не видит позицию — 10120, ждём и повторяем. */
  const закрытьСПовтором = useCallback(
    async (лонг: boolean, позиция: string, колво: number) => {
      const сторона = лонг ? "SELL" : "BUY";
      const qty = Math.abs(колво);
      for (let i = 0; i < 4; i += 1) {
        if (i > 0) await new Promise((r) => setTimeout(r, 350 * i));
        const ответ = await действие({ действие: "закрыть", сторона, позиция, колво: qty }, i > 0);
        if (ответ) return true;
        if (i > 0 && !позицииRef.current.some((п) => п.колво)) return true;
      }
      return !позицииRef.current.some((п) => п.колво);
    },
    [действие]
  );

  const очередьЗамены = useCallback((задача: () => Promise<void>) => {
    ждатьЗамену.current = задача;
    if (занятоЗамены.current) return;
    занятоЗамены.current = true;
    void (async () => {
      while (ждатьЗамену.current) {
        const fn = ждатьЗамену.current;
        ждатьЗамену.current = null;
        try {
          await fn();
        } catch {
          /* ошибка уже в стейте */
        }
      }
      занятоЗамены.current = false;
      if (!тянемRef.current) {
        правкаRef.current = false;
        window.setTimeout(() => {
          if (!тянемRef.current && !правкаRef.current) запроситьСнимокRef.current();
        }, 250);
      }
    })();
  }, []);

  /** Количество монет: маржа × плечо / цена, вниз к шагу биржи (ордер не больше заданного). */
  const колвоМонет = useCallback((цена: number) => {
    if (!(цена > 0)) return 0;
    const спека = спекаRef.current;
    const шаг = спека.шагКолва || 10 ** -Math.max(0, спека.точностьКолва || 4);
    const номинал = объемRef.current * плечоRef.current;
    let qty = округлитьВниз(номинал / цена, шаг);
    if (спека.минКолво && qty < спека.минКолво) qty = спека.минКолво;
    if (спека.минUsdt && qty * цена < спека.минUsdt) qty = округлитьВверх(спека.минUsdt / цена, шаг);
    return qty;
  }, []);

  /** Маржа больше доступной — биржа всё равно откажет (101204), говорим сразу. */
  const маржиНехватает = useCallback(() => {
    const доступно = доступноRef.current;
    if (!(доступно > 0) || объемRef.current <= доступно) return "";
    return `маржа ${форматЧисла(объемRef.current)} USDT больше доступной ${форматЧисла(доступно)}`;
  }, []);

  const сторонаПозиции = useCallback((лонг: boolean) => {
    return dualRef.current ? (лонг ? "LONG" : "SHORT") : "BOTH";
  }, []);

  const выставитьЛимит = useCallback(
    async (цена: number) => {
      const last = ценаRef.current;
      const лонг = входRef.current === "LONG";
      const сторона = лонг ? "BUY" : "SELL";
      const позиция = сторонаПозиции(лонг);
      const черезРынок = last > 0 && (лонг ? цена > last : цена < last);
      const qty = колвоМонет(цена);
      if (!(qty > 0)) {
        setОшибка("Увеличьте маржу в USDT");
        return;
      }
      const нехватка = маржиНехватает();
      if (нехватка) {
        setОшибка(нехватка);
        return;
      }
      // Ручной вход — сам ордер. Уже кликнутые TP/SL прикрепляем к лимитке (как на бирже);
      // стоп-вход их не принимает — план остаётся и встанет после исполнения.
      отметитьРучнойВход(монета.символ);
      const былTp = планTpRef.current;
      const былSl = планSlRef.current;
      const id = `черновик-${Date.now()}`;
      const черновик: ОрдерТерминала = {
        id,
        символ: монета.символ,
        сторона,
        позиция,
        тип: черезРынок ? "TRIGGER_MARKET" : "LIMIT",
        цена: черезРынок ? 0 : цена,
        стоп: черезРынок ? цена : 0,
        колво: qty,
        статус: "NEW",
        ...(былTp > 0 ? { tp: былTp } : {}),
        ...(былSl > 0 ? { sl: былSl } : {}),
      };
      setОрдера((прошлые) => [...прошлые.filter((о) => о.id !== id), черновик]);
      const сторонаПлеча = dualRef.current ? позиция : "BOTH";
      const ключПлеча = `${монета.символ}:${плечоRef.current}:${сторонаПлеча}`;
      if (плечоНаБирже.current !== ключПлеча) {
        const плечоОтвет = await действие({ действие: "плечо", плечо: плечоRef.current, сторона: сторонаПлеча }, true);
        if (плечоОтвет) плечоНаБирже.current = ключПлеча;
      }
      const ответ = await действие({
        действие: черезРынок ? "стоп" : "лимит",
        сторона,
        позиция,
        цена,
        колво: qty,
        ...(!черезРынок && былTp > 0 ? { tp: былTp } : {}),
        ...(!черезРынок && былSl > 0 ? { sl: былSl } : {}),
      });
      const настоящийId = String(ответ?.ордер?.id ?? "");
      const принятый: ОрдерТерминала = ответ?.безЗащиты ? { ...черновик, tp: undefined, sl: undefined } : черновик;
      setОрдера((прошлые) => {
        const без = прошлые.filter((о) => о.id !== id);
        if (!ответ || !настоящийId || без.some((о) => о.id === настоящийId)) return без;
        свежиеОрдера.current.set(настоящийId, Date.now());
        return [...без, { ...принятый, id: настоящийId }];
      });
      if (ответ) {
        if (!черезРынок) запомнитьРучнуюЛимитку(String(ответ.ордер?.id ?? ""), last, цена);
        const дальше: ШагКликов = былTp > 0 && былSl > 0 ? "вход" : былTp > 0 ? "sl" : "tp";
        шагКликовRef.current = дальше;
        if (меткаКурсораRef.current) меткаКурсораRef.current.textContent = ПОДПИСЬ_ШАГА[дальше];
        setОшибка(
          дальше === "вход"
            ? `${черезРынок ? "стоп-вход" : "лимитка"} ${форматЦены(цена)} стоит · TP/SL прикреплены`
            : `${черезРынок ? "стоп-вход" : "лимитка"} ${форматЦены(цена)} стоит · следующий клик — ${дальше === "sl" ? "SL" : "TP"}, потом ${дальше === "sl" ? "готово" : "SL"}`
        );
        нарисоватьЛинииRef.current();
      }
    },
    [действие, колвоМонет, маржиНехватает, монета.символ, сторонаПозиции, сохранитьПлан]
  );

  /** Чего не хватает уже стоящему входу или открытой позиции. Авторежим это не отменяет. */
  const неХватаетЗащиты = useCallback((): "tp" | "sl" | null => {
    const п = позицииRef.current[0];
    const сторона = п?.сторона;
    const естьВход =
      Boolean(п?.колво) ||
      ордераRef.current.some((о) => {
        const роль = рольОрдера(о, сторона);
        return роль === "лимит" || роль === "стоп";
      });
    if (!естьВход) return null;
    const естьTp = (п?.tp ?? 0) > 0 || ордераRef.current.some((о) => рольОрдера(о, сторона) === "tp" || (о.tp ?? 0) > 0);
    const естьSl = (п?.sl ?? 0) > 0 || ордераRef.current.some((о) => рольОрдера(о, сторона) === "sl" || (о.sl ?? 0) > 0);
    if (!естьTp) return "tp";
    if (!естьSl) return "sl";
    return null;
  }, []);
  const неХватаетRef = useRef(неХватаетЗащиты);
  неХватаетRef.current = неХватаетЗащиты;

  const выставитьЗащиту = useCallback(
    async (вид: "tp" | "sl", цена: number) => {
      const п = позицииRef.current[0];
      if (!п) {
        const лимит = ордераRef.current.find((о) => рольОрдера(о) === "лимит" && о.цена > 0);
        if (лимит) {
          const лонг = лимит.сторона === "BUY";
          const tp = вид === "tp" ? цена : лимит.tp || планTpRef.current;
          const sl = вид === "sl" ? цена : лимит.sl || планSlRef.current;
          if (вид === "tp" && ((лонг && цена <= лимит.цена) || (!лонг && цена >= лимит.цена))) {
            setОшибка(лонг ? "TP выше лимитки Long" : "TP ниже лимитки Short");
            return false;
          }
          if (вид === "sl" && ((лонг && цена >= лимит.цена) || (!лонг && цена <= лимит.цена))) {
            setОшибка(лонг ? "SL ниже лимитки Long" : "SL выше лимитки Short");
            return false;
          }
          const ответ = await действие({
            действие: "замена",
            id: лимит.id,
            сторона: лимит.сторона,
            позиция: лимит.позиция,
            тип: "LIMIT",
            цена: лимит.цена,
            колво: лимит.колво,
            tp: tp > 0 ? tp : undefined,
            sl: sl > 0 ? sl : undefined,
          });
          if (!ответ) return false;
          const новыйId = String(ответ.ордер?.id || лимит.id);
          if (новыйId !== лимит.id) {
            отметитьСнятыми([лимит.id]);
            свежиеОрдера.current.set(новыйId, Date.now());
          }
          const след = ордераRef.current.map((о) =>
            о.id === лимит.id ? { ...о, id: новыйId, tp: tp > 0 ? tp : о.tp, sl: sl > 0 ? sl : о.sl } : о
          );
          ордераRef.current = след;
          setОрдера(след);
          // План живёт до исполнения: прикреплённые к лимитке TP/SL на демо часто не становятся ордерами.
          сохранитьПлан(tp > 0 ? tp : планTpRef.current, sl > 0 ? sl : планSlRef.current);
          нарисоватьЛинииRef.current();
          setОшибка("");
          const дальше: ШагКликов = вид === "tp" && !(sl > 0) ? "sl" : "вход";
          шагКликовRef.current = дальше;
          if (меткаКурсораRef.current) меткаКурсораRef.current.textContent = ПОДПИСЬ_ШАГА[дальше];
          return true;
        }
        if (вид === "tp") сохранитьПлан(цена, планSlRef.current);
        else сохранитьПлан(планTpRef.current, цена);
        нарисоватьЛинииRef.current();
        setОшибка(`${вид.toUpperCase()} ${форматЦены(цена)} · поставьте вход ЛКМ`);
        const дальшеПлан: ШагКликов = вид === "tp" ? "sl" : "вход";
        шагКликовRef.current = дальшеПлан;
        if (меткаКурсораRef.current) меткаКурсораRef.current.textContent = ПОДПИСЬ_ШАГА[дальшеПлан];
        return true;
      }
      const лонг = п.колво > 0 && !/SHORT/i.test(п.сторона);
      const сторона = лонг ? "SELL" : "BUY";
      const позиция = dualRef.current ? (лонг ? "LONG" : "SHORT") : "BOTH";
      const qty = Math.abs(п.колво);
      if (!(qty > 0) || !(цена > 0)) {
        setОшибка("Нет количества или цены для TP/SL");
        return false;
      }
      if (вид === "tp" && ((лонг && цена <= п.средняя) || (!лонг && цена >= п.средняя))) {
        setОшибка(лонг ? "TP выше средней Long" : "TP ниже средней Short");
        return false;
      }
      if (вид === "sl" && ((лонг && цена >= п.средняя) || (!лонг && цена <= п.средняя))) {
        setОшибка(лонг ? "SL ниже средней Long" : "SL выше средней Short");
        return false;
      }
      // TP — лимитка: уже пройденный тейк биржа исполнит сразу по цене не хуже TP. SL — стоп-маркет:
      // если цена уже за ним, стоп сработал бы немедленно — закрываем так же, как сделала бы биржа.
      if (вид === "sl" && проверкаTpSlРынок("sl", цена, лонг)) {
        const закрыто = await закрытьСПовтором(лонг, позиция, qty);
        if (закрыто) {
          сохранитьПлан(0, 0);
          setОшибка("цена уже за SL — позиция закрыта по стопу");
          return true;
        }
        setОшибка(проверкаTpSlРынок("sl", цена, лонг));
        return false;
      }
      const существующий = ордераRef.current.find((о) => рольОрдера(о, п.сторона) === вид);
      if (существующий) {
        const лимиткаТейк = ПОЛЕ_ЦЕНЫ(существующий) === "цена";
        const замена = await действие({
          действие: "замена",
          id: существующий.id,
          сторона: существующий.сторона,
          позиция: существующий.позиция || позиция,
          тип: существующий.тип,
          цена,
          колво: существующий.колво || qty,
          закрытие: лимиткаТейк || undefined,
        });
        if (!замена) return false;
        const новыйId = String(замена.ордер?.id || существующий.id);
        if (новыйId !== существующий.id) {
          отметитьСнятыми([существующий.id]);
          const след = ордераRef.current.map((о) =>
            о.id === существующий.id ? { ...о, id: новыйId, ...(лимиткаТейк ? { цена } : { стоп: цена }) } : о
          );
          ордераRef.current = след;
          setОрдера(след);
          свежиеОрдера.current.set(новыйId, Date.now());
        }
        if (вид === "tp") сохранитьПлан(0, планSlRef.current);
        else сохранитьПлан(планTpRef.current, 0);
        шагКликовRef.current = вид === "tp" ? "sl" : "вход";
        if (меткаКурсораRef.current) меткаКурсораRef.current.textContent = ПОДПИСЬ_ШАГА[шагКликовRef.current];
        return true;
      }
      const ответ = await действие({
        действие: вид,
        сторона,
        позиция,
        цена,
        колво: qty,
      });
      if (ответ) {
        // Сразу кладём в список: до подтверждения по WS повторная проверка не должна ставить второй.
        const id = String(ответ.ордер?.id ?? "");
        if (id && !ордераRef.current.some((о) => о.id === id)) {
          const след = [
            ...ордераRef.current,
            {
              id,
              символ: монета.символ,
              сторона: сторона as "BUY" | "SELL",
              позиция,
              ...(вид === "tp"
                ? { тип: "LIMIT", цена, стоп: 0, закрытие: true }
                : { тип: "STOP_MARKET", цена: 0, стоп: цена, закрытие: true }),
              колво: qty,
              статус: "NEW",
            },
          ];
          ордераRef.current = след;
          setОрдера(след);
          свежиеОрдера.current.set(id, Date.now());
        }
        if (вид === "tp") сохранитьПлан(0, планSlRef.current);
        else сохранитьПлан(планTpRef.current, 0);
        setОшибка("");
        шагКликовRef.current = вид === "tp" ? "sl" : "вход";
        if (меткаКурсораRef.current) меткаКурсораRef.current.textContent = ПОДПИСЬ_ШАГА[шагКликовRef.current];
        return true;
      }
      return false;
    },
    [действие, сохранитьПлан, проверкаTpSlРынок, неХватаетЗащиты, закрытьСПовтором]
  );

  const убратьОрдера = useCallback((ids: string[]) => {
    отметитьСнятыми(ids);
    const убрать = new Set(ids);
    const след = ордераRef.current.filter((о) => !убрать.has(о.id));
    ордераRef.current = след;
    setОрдера(след);
    нарисоватьЛинииRef.current();
  }, []);

  const сброситьВход = useCallback(() => {
    сохранитьПлан(0, 0);
    шагКликовRef.current = "вход";
    if (меткаКурсораRef.current) меткаКурсораRef.current.textContent = ПОДПИСЬ_ШАГА.вход;
  }, [сохранитьПлан]);

  const отменить = useCallback(
    async (id: string) => {
      if (id.startsWith("черновик-")) {
        убратьОрдера([id]);
        return;
      }
      const сторона = позицииRef.current[0]?.колво ? позицииRef.current[0].сторона : undefined;
      const цель = ордераRef.current.find((о) => о.id === id);
      const роль = цель ? рольОрдера(цель, сторона) : "другое";
      const входной = роль === "лимит" || роль === "стоп";
      // Без позиции TP/SL висят только ради входа — снимаем их вместе с ним.
      const защита =
        входной && !сторона
          ? ордераRef.current.filter((о) => {
              const р = рольОрдера(о, сторона);
              return о.id !== id && (р === "tp" || р === "sl");
            })
          : [];
      const ответ = await действие({ действие: "отмена", id });
      if (!ответ) return;
      убратьОрдера([id]);
      if (входной) {
        сброситьВход();
        setОшибка("");
      }
      for (const о of защита) {
        if (await действие({ действие: "отмена", id: о.id }, true)) убратьОрдера([о.id]);
      }
    },
    [действие, убратьОрдера, сброситьВход]
  );

  const отменитьВсе = useCallback(async () => {
    const ids = ордераRef.current.map((о) => о.id);
    const ответ = await действие({ действие: "отменаВсе" });
    if (!ответ) return;
    убратьОрдера(ids);
    сброситьВход();
    setОшибка("");
  }, [действие, убратьОрдера, сброситьВход]);

  const закрытьПозицию = useCallback(
    async (п: ПозицияТерминала) => {
      const лонг = п.колво > 0 && !/SHORT/i.test(п.сторона);
      await закрытьСПовтором(лонг, dualRef.current ? (лонг ? "LONG" : "SHORT") : п.сторона || "BOTH", Math.abs(п.колво));
    },
    [закрытьСПовтором]
  );

  /**
   * Новый размер касается и уже стоящего входа: лимитка / стоп-вход без позиции получает новое количество
   * (amend на BingX, id тот же). Пока позиция открыта, вход не трогаем — это доливка, не правка.
   */
  const применитьРазмер = useCallback(async () => {
    if (позицииRef.current.some((п) => п.колво)) return;
    const входы = ордераRef.current.filter((о) => {
      const р = рольОрдера(о);
      return (р === "лимит" || р === "стоп") && !о.id.startsWith("черновик-");
    });
    for (const о of входы) {
      const цена = ценаОрдера(о);
      const qty = колвоМонет(цена);
      if (!(qty > 0) || Math.abs(qty - о.колво) < 1e-12) continue;
      const нехватка = маржиНехватает();
      if (нехватка) {
        setОшибка(нехватка);
        return;
      }
      const ответ = await действие({
        действие: "размер",
        id: о.id,
        колво: qty,
        тип: о.тип,
        цена,
        сторона: о.сторона,
        позиция: о.позиция,
        tp: о.tp,
        sl: о.sl,
      });
      if (!ответ) return;
      const новыйId = String(ответ.ордер?.id || о.id);
      if (новыйId !== о.id) {
        отметитьСнятыми([о.id]);
        свежиеОрдера.current.set(новыйId, Date.now());
      }
      const след = ордераRef.current.map((x) => (x.id === о.id ? { ...x, id: новыйId, колво: qty } : x));
      ордераRef.current = след;
      setОрдера(след);
      нарисоватьЛинииRef.current();
      setОшибка(`размер ордера: ${qty} (${форматЧисла(qty * цена)} USDT)`);
    }
  }, [действие, колвоМонет, маржиНехватает]);

  const сменитьПлечо = useCallback(
    async (значение: number) => {
      const n = Math.max(1, Math.min(125, Math.round(значение)));
      setПлечо(n);
      setПлечоВвод(String(n));
      плечоRef.current = n;
      плечоЗадано.current = true;
      window.localStorage.setItem(`торг-плечо:${монета.символ}`, String(n));
      const стороны = dualRef.current ? ["LONG", "SHORT"] : ["BOTH"];
      let всё = true;
      for (const сторона of стороны) {
        const ключ = `${монета.символ}:${n}:${сторона}`;
        if (плечоНаБирже.current === ключ) continue;
        if (await действие({ действие: "плечо", плечо: n, сторона })) плечоНаБирже.current = ключ;
        else всё = false;
      }
      if (всё) await применитьРазмер();
    },
    [действие, монета.символ, применитьРазмер]
  );

  const принятьОбъем = useCallback(
    (текст: string) => {
      const n = Number(текст.replace(",", "."));
      if (!(n > 0)) {
        setОбъемВвод(String(объемRef.current));
        return;
      }
      const маржа = Math.round(n * 100) / 100;
      setОбъемВвод(String(маржа));
      объемRef.current = маржа;
      setОбъем(маржа);
      void применитьРазмер();
    },
    [применитьРазмер]
  );

  const округлитьЦену = useCallback((цена: number) => {
    const спека = спекаRef.current;
    const шаг = спека.шагЦены || 10 ** -Math.max(0, спека.точностьЦены || 6);
    return округлить(цена, шаг);
  }, []);

  /** Автовход Digash через общий модуль (сетка + терминал). */
  const попробоватьАвтовход = useCallback(
    async (план: ПланВхода, входPct: number, ценаМозга?: number) => {
      if (чужойRef.current || !автовходВклRef.current || автовходШлём.current) return;
      автовходШлём.current = true;
      try {
        const занят =
          позицииRef.current.some((п) => п.колво) ||
          ордераRef.current.some((о) => {
            const р = рольОрдера(о);
            return р === "лимит" || р === "стоп" || /^MARKET$/i.test(о.тип);
          });
        const рез = await выполнитьАвтовход({
          символ: монета.символ,
          режим,
          цена: ценаМозга || ценаRef.current,
          план,
          входPct,
          доступноUsdt: доступноRef.current,
          открытыхПозиций: занят ? 1 : 0,
          занятСимвол: занят,
          dual: dualRef.current,
        });
        setАвтоСтатус(рез.причина);
        if (рез.ок) {
          // Автовход выставил на бирже своё плечо — поле показывает реальное.
          setПлечо(АВТО_ПЛЕЧО);
          setПлечоВвод(String(АВТО_ПЛЕЧО));
          window.localStorage.setItem(`торг-плечо:${монета.символ}`, String(АВТО_ПЛЕЧО));
          плечоRef.current = АВТО_ПЛЕЧО;
          плечоНаБирже.current = `${монета.символ}:${АВТО_ПЛЕЧО}:${dualRef.current ? (план.вверх ? "LONG" : "SHORT") : "BOTH"}`;
          setВход(план.вверх ? "LONG" : "SHORT");
          входRef.current = план.вверх ? "LONG" : "SHORT";
          // SL/TP уже на бирже (прикреплены к входу). Локальный план не держим: иначе эффект
          // «план после открытия» поставил бы вторую пару, пока ордера ещё не пришли по WS.
          сохранитьПлан(0, 0);
          setОшибка(`авто ${план.вверх ? "LONG" : "SHORT"} ${входPct}% · ${план.сценарий}`);
          запроситьСнимок();
        } else if (!/кулдаун|уже шлём|символ занят|макс|на паузе|другая вкладка/.test(рез.причина)) {
          setОшибка(`авто: ${рез.причина}`);
        }
      } finally {
        автовходШлём.current = false;
      }
    },
    [монета.символ, режим, сохранитьПлан, запроситьСнимок]
  );

  useEffect(() => {
    setАвтовход(загрузитьАвтовход());
    return подписатьсяНаАвтовход((вкл) => {
      автовходВклRef.current = вкл;
      setАвтовход(вкл);
      setАвтоСтатус(вкл ? "ждём вердикт" : "выкл");
    });
  }, []);

  // Сброс ключа автовхода когда позиция закрыта — можно снова ловить сигнал.
  useEffect(() => {
    if (позиции.some((п) => п.колво)) return;
    автовходКлюч.current = "";
  }, [позиции]);

  useEffect(() => подключитьМозг(монета.символ, "терминал"), [монета.символ]);

  // Мозг сказал ВХОД → рынок + план SL/TP.
  useEffect(() => {
    if (!автовход) return;
    if (!мозгВедёт(монета.символ, "терминал")) return;
    if (!картина?.входЕсть || !картина.план) return;
    const план = картина.план;
    void попробоватьАвтовход(план, картина.входPct ?? план.уверенность, картина.лог?.цена);
  }, [картина, автовход, попробоватьАвтовход, монета.символ]);

  const отправитьЗамену = useCallback(
    (id: string, цена: number, роль: "лимит" | "tp" | "sl" | "стоп") => {
      if (биржаНаПаузе()) {
        setОшибка(текстПаузыБиржи() || "биржа на паузе");
        запроситьСнимокRef.current(true);
        return;
      }
      правкаRef.current = true;
      очередьЗамены(async () => {
        const актуальный = (() => {
          let t = id;
          for (let i = 0; i < 8; i += 1) {
            const n = живыеIdЗамены.current.get(t);
            if (!n || n === t) return t;
            t = n;
          }
          return t;
        })();
        const ордер = ордераRef.current.find((о) => о.id === актуальный) ?? ордераRef.current.find((о) => о.id === id);
        if (!ордер) return;
        const спека = спекаRef.current;
        const шаг = спека.шагЦены || 10 ** -Math.max(0, спека.точностьЦены || 6);
        const ценаШаг = округлить(цена, шаг);
        const отказ = проверитьПерестановку(роль, ценаШаг, ордер.сторона);
        if (отказ) {
          setОшибка(отказ);
          запроситьСнимокRef.current(true);
          return;
        }
        const шагКолва = спека.шагКолва || 10 ** -Math.max(0, спека.точностьКолва || 4);
        const колво = округлитьВниз(ордер.колво || Math.abs(позицииRef.current[0]?.колво ?? 0), шагКолва);
        if (!(колво > 0)) {
          setОшибка("нет количества для перестановки");
          return;
        }
        // cancelReplace ставит ордер заново: прикреплённые TP/SL лимитки надо передать снова, иначе пропадут.
        const лимит = рольОрдера(ордер) === "лимит";
        const tp = лимит ? Number(ордер.tp ?? 0) : 0;
        const sl = лимит ? Number(ордер.sl ?? 0) : 0;
        const лонг = ордер.сторона === "BUY";
        if (tp > 0 && (лонг ? tp <= ценаШаг : tp >= ценаШаг)) {
          setОшибка(`лимитка за TP ${форматЦены(tp)} — сначала передвиньте TP`);
          запроситьСнимокRef.current(true);
          return;
        }
        if (sl > 0 && (лонг ? sl >= ценаШаг : sl <= ценаШаг)) {
          setОшибка(`лимитка за SL ${форматЦены(sl)} — сначала передвиньте SL`);
          запроситьСнимокRef.current(true);
          return;
        }
        const ждать = (времяЗамены.current.get(ордер.id) ?? 0) + 1100 - Date.now();
        if (ждать > 0) await new Promise((r) => setTimeout(r, ждать));
        const json = (await действие(
          {
            действие: "замена",
            id: ордер.id,
            сторона: ордер.сторона,
            позиция: ордер.позиция || "BOTH",
            тип: ордер.тип,
            цена: ценаШаг,
            колво,
            tp: tp > 0 ? tp : undefined,
            sl: sl > 0 ? sl : undefined,
            закрытие: ордер.закрытие || (!лимит && ПОЛЕ_ЦЕНЫ(ордер) === "цена") || undefined,
          },
          true
        )) as { ордер?: { id?: string } } | undefined;
        if (!json) {
          setОшибка((была) => была || "биржа не переставила ордер — вернули на место");
          запроситьСнимокRef.current(true);
          return;
        }
        const новыйId = String(json.ордер?.id || ордер.id);
        const до = Date.now() + ДЕРЖАТЬ_ЦЕНУ_МС;
        ждёмЦену.current.set(`${новыйId}|${ПОЛЕ_ЦЕНЫ(ордер)}`, { значение: ценаШаг, до });
        живыеIdЗамены.current.set(ордер.id, новыйId);
        живыеIdЗамены.current.set(id, новыйId);
        времяЗамены.current.set(ордер.id, Date.now());
        времяЗамены.current.set(новыйId, Date.now());
        if (новыйId !== ордер.id) {
          отметитьСнятыми([ордер.id]);
          свежиеОрдера.current.set(новыйId, Date.now());
        }
        if (тянемRef.current?.id === ордер.id || тянемRef.current?.id === id) тянемRef.current.id = новыйId;
        const линия = линииRef.current.get(`ord-${ордер.id}`) ?? линииRef.current.get(`ord-${id}`);
        if (линия && новыйId !== ордер.id) {
          линииRef.current.delete(`ord-${ордер.id}`);
          линииRef.current.delete(`ord-${id}`);
          линииRef.current.set(`ord-${новыйId}`, линия);
        }
        setОшибка("");
        const след = ордераRef.current.map((о) =>
          о.id === ордер.id || о.id === id
            ? {
                ...о,
                id: новыйId,
                цена: ПОЛЕ_ЦЕНЫ(о) === "цена" ? ценаШаг : о.цена,
                стоп: ПОЛЕ_ЦЕНЫ(о) === "цена" ? о.стоп : ценаШаг,
              }
            : о
        );
        ордераRef.current = след;
        setОрдера(след);
      });
    },
    [действие, очередьЗамены, проверитьПерестановку]
  );

  /**
   * Новые TP/SL у лимитки (0 — убрать). BingX не правит вложенные TP/SL отдельно —
   * только cancelReplace той же лимитки с новыми takeProfit/stopLoss.
   */
  const заменитьВложенные = useCallback(
    (idЛимитки: string, tp: number, sl: number) => {
      if (биржаНаПаузе()) {
        setОшибка(текстПаузыБиржи() || "биржа на паузе");
        запроситьСнимокRef.current(true);
        return;
      }
      правкаRef.current = true;
      очередьЗамены(async () => {
        let актуальный = idЛимитки;
        for (let i = 0; i < 8; i += 1) {
          const n = живыеIdЗамены.current.get(актуальный);
          if (!n || n === актуальный) break;
          актуальный = n;
        }
        const лимит = ордераRef.current.find((о) => о.id === актуальный && рольОрдера(о) === "лимит");
        if (!лимит) return;
        const лонг = лимит.сторона === "BUY";
        if (tp > 0 && (лонг ? tp <= лимит.цена : tp >= лимит.цена)) {
          setОшибка(лонг ? "TP для Long выше лимитки" : "TP для Short ниже лимитки");
          запроситьСнимокRef.current(true);
          return;
        }
        if (sl > 0 && (лонг ? sl >= лимит.цена : sl <= лимит.цена)) {
          setОшибка(лонг ? "SL для Long ниже лимитки" : "SL для Short выше лимитки");
          запроситьСнимокRef.current(true);
          return;
        }
        const ждать = (времяЗамены.current.get(лимит.id) ?? 0) + 1100 - Date.now();
        if (ждать > 0) await new Promise((r) => setTimeout(r, ждать));
        const json = (await действие(
          {
            действие: "замена",
            id: лимит.id,
            сторона: лимит.сторона,
            позиция: лимит.позиция || "BOTH",
            тип: "LIMIT",
            цена: лимит.цена,
            колво: лимит.колво,
            tp: tp > 0 ? tp : undefined,
            sl: sl > 0 ? sl : undefined,
          },
          true
        )) as { ордер?: { id?: string } } | undefined;
        if (!json) {
          setОшибка((была) => была || "биржа не приняла TP/SL — вернули на место");
          запроситьСнимокRef.current(true);
          return;
        }
        const новыйId = String(json.ордер?.id || лимит.id);
        const до = Date.now() + ДЕРЖАТЬ_ЦЕНУ_МС;
        ждёмЦену.current.set(`${новыйId}|tp`, { значение: tp > 0 ? tp : 0, до });
        ждёмЦену.current.set(`${новыйId}|sl`, { значение: sl > 0 ? sl : 0, до });
        живыеIdЗамены.current.set(лимит.id, новыйId);
        времяЗамены.current.set(лимит.id, Date.now());
        времяЗамены.current.set(новыйId, Date.now());
        if (новыйId !== лимит.id) {
          отметитьСнятыми([лимит.id]);
          свежиеОрдера.current.set(новыйId, Date.now());
        }
        const след = ордераRef.current.map((о) =>
          о.id === лимит.id ? { ...о, id: новыйId, tp: tp > 0 ? tp : undefined, sl: sl > 0 ? sl : undefined } : о
        );
        ордераRef.current = след;
        setОрдера(след);
        сохранитьПлан(tp > 0 ? tp : 0, sl > 0 ? sl : 0);
        setОшибка("");
      });
    },
    [действие, очередьЗамены, сохранитьПлан]
  );
  const заменитьВложенныеRef = useRef(заменитьВложенные);
  заменитьВложенныеRef.current = заменитьВложенные;

  const нарисоватьЛинии = useCallback(() => {
    const свечи = свечиRef.current;
    if (!свечи) return;
    const нужные = new Set<string>();
    const last = ценаRef.current;
    const тянем = тянемRef.current;
    const база =
      тянем && (тянем.роль === "лимит" || тянем.роль === "стоп")
        ? тянем.цена
        : базаВхода(позицииRef.current, ордераRef.current, last);
    const добавить = (id: string, price: number, color: string, title: string, lineStyle: number, толщина: 1 | 2 | 3 = 1) => {
      if (!(price > 0)) return;
      нужные.add(id);
      const есть = линииRef.current.get(id);
      const опции = {
        price,
        color,
        title,
        lineWidth: толщина,
        lineStyle,
        axisLabelVisible: true,
        axisLabelColor: color,
        axisLabelTextColor: "#071018",
      };
      if (есть) есть.applyOptions(опции);
      else линииRef.current.set(id, свечи.createPriceLine(опции));
    };

    const защитаПозиции = однаЗащита(позицииRef.current[0] ?? null, ордераRef.current, last);
    for (const п of позицииRef.current) {
      const pnl = pnlПозиции(п, last);
      const лонг = п.колво > 0 && !/SHORT/i.test(п.сторона);
      const цвет = pnl >= 0 ? "#22c55e" : "#f43f5e";
      const сторона = лонг ? "Long" : "Short";
      добавить(`pos-${п.сторона}`, п.средняя, цвет, `${сторона} ${форматPnl(pnl)}`, 0);
    }
    const тянемЗащиту = тянем && !тянем.план && !тянем.вложен && (тянем.роль === "tp" || тянем.роль === "sl") ? тянем.роль : null;
    const ценаЗащитыTp = тянемЗащиту === "tp" ? тянем!.цена : защитаПозиции.tp;
    const ценаЗащитыSl = тянемЗащиту === "sl" ? тянем!.цена : защитаПозиции.sl;
    if (ценаЗащитыTp > 0) добавить("защита-tp", ценаЗащитыTp, "#22c55e", подписьTpSl("tp", ценаЗащитыTp, база), 0, тянемЗащиту === "tp" ? 3 : 2);
    if (ценаЗащитыSl > 0) добавить("защита-sl", ценаЗащитыSl, "#f43f5e", подписьTpSl("sl", ценаЗащитыSl, база), 0, тянемЗащиту === "sl" ? 3 : 2);

    const естьОпора =
      позицииRef.current.some((п) => п.колво) ||
      ордераRef.current.some((о) => {
        const рольВхода = рольОрдера(о);
        return рольВхода === "лимит" || рольВхода === "стоп";
      });
    const ценаПланаTp = естьОпора && тянем?.план && тянем.роль === "tp" ? тянем.цена : естьОпора ? планTpRef.current : 0;
    const ценаПланаSl = естьОпора && тянем?.план && тянем.роль === "sl" ? тянем.цена : естьОпора ? планSlRef.current : 0;
    if (ценаПланаTp > 0) {
      добавить("plan-tp", ценаПланаTp, "#86efac", подписьTpSl("tp", ценаПланаTp, база), 1, тянем?.план && тянем.роль === "tp" ? 3 : 2);
    }
    if (ценаПланаSl > 0) {
      добавить("plan-sl", ценаПланаSl, "#fda4af", подписьTpSl("sl", ценаПланаSl, база), 1, тянем?.план && тянем.роль === "sl" ? 3 : 2);
    }

    const сторонаПозиции = позицииRef.current[0]?.сторона;
    for (const о of ордераRef.current) {
      const тянемЭтот = тянем && !тянем.план && тянем.id === о.id;
      const роль = тянемЭтот ? тянем!.роль : рольОрдера(о, сторонаПозиции);
      const цена = тянемЭтот ? тянем!.цена : ценаОрдера(о);
      const толщина: 1 | 2 | 3 = тянемЭтот ? 3 : 2;
      if (роль === "лимит" || роль === "стоп") {
        const цвет = о.сторона === "BUY" ? "#38bdf8" : "#fb923c";
        const имя = роль === "стоп" ? (о.сторона === "BUY" ? "Stop Buy" : "Stop Sell") : о.сторона === "BUY" ? "Buy" : "Sell";
        добавить(`ord-${о.id}`, цена, цвет, `${имя} ${форматЦены(цена)}`, 2, толщина);
      }
      // TP/SL, прикреплённые к лимитке: сработают при её исполнении, тянутся как обычные линии.
      if (роль === "лимит" && !позицииRef.current.some((п) => п.колво)) {
        const базаЛимитки = тянемЭтот ? цена : ценаОрдера(о);
        for (const вид of ["tp", "sl"] as const) {
          const тянемВлож = тянем?.вложен === о.id && тянем.роль === вид;
          const значение = тянемВлож ? тянем!.цена : Number(о[вид] ?? 0);
          if (!(значение > 0)) continue;
          добавить(
            `влож-${вид}-${о.id}`,
            значение,
            вид === "tp" ? "#22c55e" : "#f43f5e",
            подписьTpSl(вид, значение, базаЛимитки),
            0,
            тянемВлож ? 3 : 2
          );
        }
      }
    }

    for (const [id, линия] of линииRef.current) {
      if (!нужные.has(id)) {
        // Не трогаем линию, которую сейчас тянем — иначе она «пропадает».
        if (тянем && id === ключЛинииТяги(тянем)) continue;
        try {
          свечи.removePriceLine(линия);
        } catch {
          /* already gone */
        }
        линииRef.current.delete(id);
      }
    }
    if (!тянем) {
      пересчитатьМасштабRef.current();
      показатьЛиквRef.current();
      window.requestAnimationFrame(() => показатьЛиквRef.current());
    }
  }, []);

  const выставитьЛимитRef = useRef(выставитьЛимит);
  const выставитьЗащитуRef = useRef(выставитьЗащиту);
  /** Клик по стакану — та же очередь, что у клика по графику. */
  const ценаСоСтакана = useCallback(
    (цена: number, кнопки: { shift: boolean; ctrl: boolean }) => {
      const ц = округлитьЦену(цена);
      if (кнопки.shift) void выставитьЗащитуRef.current("sl", ц);
      else if (кнопки.ctrl) void выставитьЗащитуRef.current("tp", ц);
      else {
        const шаг = шагКликовRef.current;
        if (шаг === "tp" || шаг === "sl") void выставитьЗащитуRef.current(шаг, ц);
        else {
          const нужно = неХватаетЗащиты();
          if (нужно) void выставитьЗащитуRef.current(нужно, ц);
          else void выставитьЛимитRef.current(ц);
        }
      }
    },
    [округлитьЦену, неХватаетЗащиты]
  );
  /** Курсор над стаканом — горизонталь перекрестия продолжается и на графике, на той же цене. */
  const курсорСоСтакана = useCallback((цена: number | null) => {
    const chart = chartRef.current;
    const серия = свечиRef.current;
    if (!chart || !серия) return;
    if (цена == null || !(цена > 0)) {
      chart.clearCrosshairPosition();
      return;
    }
    const бары = серия.data();
    const последний = бары[бары.length - 1];
    if (!последний) return;
    chart.setCrosshairPosition(цена, последний.time, серия);
  }, []);
  const отменитьRef = useRef(отменить);
  const отправитьЗаменуRef = useRef(отправитьЗамену);
  const снимокRef = useRef(снимок);
  const запроситьСнимокRef = useRef(запроситьСнимок);
  const нарисоватьЛинииRef = useRef(нарисоватьЛинии);
  const сохранитьПланRef = useRef(сохранитьПлан);
  выставитьЛимитRef.current = выставитьЛимит;
  выставитьЗащитуRef.current = выставитьЗащиту;
  отменитьRef.current = отменить;
  отправитьЗаменуRef.current = отправитьЗамену;
  снимокRef.current = снимок;
  запроситьСнимокRef.current = запроситьСнимок;
  нарисоватьЛинииRef.current = нарисоватьЛинии;
  сохранитьПланRef.current = сохранитьПлан;

  // Позиция закрылась (TP, SL, вручную) и нового входа нет — план прошлой сделки больше не нужен.
  const былаПозиция = useRef(false);
  const таймерКонцаСделки = useRef(0);
  useEffect(() => {
    const есть = позиции.some((п) => п.колво);
    const была = былаПозиция.current;
    былаПозиция.current = есть;
    if (!была || есть || чужой) return;
    window.clearTimeout(таймерКонцаСделки.current);
    таймерКонцаСделки.current = window.setTimeout(() => {
      if (позицииRef.current.some((п) => п.колво)) return;
      // Сделка закрылась по TP — висит SL, по SL — висит лимитка-тейк. Снимаем остаток, как OCO на бирже.
      const остаток = ордераRef.current.filter((о) => /^\d+$/.test(о.id) && закрывающийОрдер(о));
      if (остаток.length) {
        void (async () => {
          try {
            const ответ = await fetch(`/api/torg?режим=${режим}&символ=${монета.символ}`, { cache: "no-store" });
            const json = (await ответ.json()) as { ошибка?: string; позиции?: ПозицияТерминала[] };
            // Не уверены, что позиции нет, — стоп не трогаем.
            if (json.ошибка || (json.позиции ?? []).some((п) => п.колво && п.символ === монета.символ)) return;
          } catch {
            return;
          }
          for (const о of остаток) {
            if (await действие({ действие: "отмена", id: о.id }, true)) убратьОрдера([о.id]);
          }
        })();
      }
      const естьВход = ордераRef.current.some((о) => {
        const р = рольОрдера(о);
        return (р === "лимит" || р === "стоп") && !закрывающийОрдер(о);
      });
      if (естьВход) return;
      if (планTpRef.current > 0 || планSlRef.current > 0) сохранитьПлан(0, 0);
      шагКликовRef.current = "вход";
      if (меткаКурсораRef.current) меткаКурсораRef.current.textContent = ПОДПИСЬ_ШАГА.вход;
    }, 2_000);
  }, [позиции, ордера, чужой, сохранитьПлан, действие, убратьОрдера, режим, монета.символ]);
  useEffect(() => () => window.clearTimeout(таймерКонцаСделки.current), []);

  useEffect(() => {
    if (входВыбран.current) return;
    const п = позиции[0];
    if (!п) return;
    setВход(/SHORT/i.test(п.сторона) ? "SHORT" : "LONG");
  }, [позиции]);

  useEffect(() => {
    нарисоватьЛинии();
  }, [ордера, позиции, монета.цена, планTp, планSl, нарисоватьЛинии]);

  // Ручной вход закончился (нет ни позиции, ни входного ордера) — монету снова может защищать авто.
  useEffect(() => {
    if (чужой || !ручнойВход(монета.символ)) return;
    if (позиции.some((п) => п.колво)) return;
    const естьВход = ордера.some((о) => {
      const р = рольОрдера(о);
      return р === "лимит" || р === "стоп";
    });
    if (естьВход || давностьРучногоВхода(монета.символ) < 20_000) return;
    забытьРучнойВход(монета.символ);
  }, [ордера, позиции, монета.символ, чужой]);

  useEffect(() => {
    if (чужой || тянемRef.current) return;
    const п = позиции[0];
    if (!п?.колво) return;
    const лишние = однаЗащита(п, ордера, п.средняя).лишние;
    if (лишние.length) void снятьЛишниеЗащиты(режим, монета.символ, лишние);
  }, [ордера, позиции, монета.символ, режим, чужой]);

  useEffect(() => {
    const нужно = неХватаетЗащиты();
    // После тейка шаг уже sl: не откатывать его обратно, пока биржа не подтвердила тейк.
    if (шагКликовRef.current === "sl" && нужно === "tp") return;
    if (!нужно || шагКликовRef.current === нужно) return;
    шагКликовRef.current = нужно;
    if (меткаКурсораRef.current) меткаКурсораRef.current.textContent = ПОДПИСЬ_ШАГА[нужно];
  }, [ордера, позиции, неХватаетЗащиты]);

  // Стираем локальный план, только когда на бирже уже есть ЖИВОЙ TP/SL ордер.
  // Прикреплённые к лимитке о.tp/о.sl после исполнения пропадают — план должен дожить до позиции.
  useEffect(() => {
    const сторона = позиции[0]?.сторона;
    const наПозицииTp = (позиции[0]?.tp ?? 0) > 0;
    const наПозицииSl = (позиции[0]?.sl ?? 0) > 0;
    const естьTp = наПозицииTp || ордера.some((о) => рольОрдера(о, сторона) === "tp");
    const естьSl = наПозицииSl || ордера.some((о) => рольОрдера(о, сторона) === "sl");
    if (!естьTp && !естьSl) return;
    const tp = естьTp ? 0 : планTpRef.current;
    const sl = естьSl ? 0 : планSlRef.current;
    if (tp === планTpRef.current && sl === планSlRef.current) return;
    сохранитьПлан(tp, sl);
  }, [ордера, позиции, сохранитьПлан]);

  // После открытия позиции сразу ставим запланированные TP/SL. Если цена уже прошла уровень — закрываем, как биржа.
  useEffect(() => {
    if (чужой) return;
    const п = позиции[0];
    if (!п?.колво || планШлём.current) return;
    const tp = планTpRef.current;
    const sl = планSlRef.current;
    if (!(tp > 0) && !(sl > 0)) return;
    const сторонаПоз = п.сторона;
    const естьTp = (п.tp ?? 0) > 0 || ордера.some((о) => рольОрдера(о, сторонаПоз) === "tp");
    const естьSl = (п.sl ?? 0) > 0 || ордера.some((о) => рольОрдера(о, сторонаПоз) === "sl");
    if ((!(tp > 0) || естьTp) && (!(sl > 0) || естьSl)) return;
    const ключ = `${монета.символ}:${tp}:${sl}`;
    if (планОтказКлюч.current === ключ) return;
    const лонг = п.колво > 0 && !/SHORT/i.test(п.сторона);
    планШлём.current = true;
    планОтказКлюч.current = ключ;
    void (async () => {
      let снова = false;
      try {
        const позицияСторона = dualRef.current ? (лонг ? "LONG" : "SHORT") : п.сторона || "BOTH";
        const qty = Math.abs(п.колво);
        // Стоп уже пройден — стоп-маркет сработал бы сразу, закрываем как биржа. Тейк — лимиткой всегда.
        const slПройден = sl > 0 && !естьSl && Boolean(проверкаTpSlРынок("sl", sl, лонг));
        if (slПройден) {
          const закрыто = await закрытьСПовтором(лонг, позицияСторона, qty);
          if (закрыто) {
            сохранитьПлан(0, 0);
            setОшибка("цена уже за SL — позиция закрыта по стопу");
            return;
          }
          снова = true;
        }
        if (sl > 0 && !естьSl && !slПройден) {
          if (!(await выставитьЗащиту("sl", sl))) снова = true;
        }
        if (tp > 0 && !естьTp && позицииRef.current.some((х) => х.колво)) {
          if (!(await выставитьЗащиту("tp", tp))) снова = true;
        }
        if (!неХватаетRef.current()) {
          шагКликовRef.current = "вход";
          if (меткаКурсораRef.current) меткаКурсораRef.current.textContent = ПОДПИСЬ_ШАГА.вход;
        }
      } finally {
        планШлём.current = false;
        if (!снова) return;
        отложитьДоКонцаПаузы(() => {
          if (планОтказКлюч.current === ключ) планОтказКлюч.current = "";
        });
        const попыток = (планПопытки.current.get(ключ) ?? 0) + 1;
        планПопытки.current.set(ключ, попыток);
        // Биржа упорно не берёт уровень — оставляем его планом на графике, без бесконечных повторов.
        if (попыток >= 3 && паузаБиржиОсталось() <= 0) return;
        const ждать = паузаБиржиОсталось() > 0 ? паузаБиржиОсталось() + 1500 : 2000 * попыток;
        window.setTimeout(() => {
          if (планОтказКлюч.current !== ключ) return;
          планОтказКлюч.current = "";
          if (позицииRef.current.some((х) => х.колво)) setПовторЗащиты((n) => n + 1);
        }, ждать);
      }
    })();
  }, [позиции, ордера, выставитьЗащиту, проверкаTpSlРынок, монета.символ, чужой, повторЗащиты, закрытьСПовтором, сохранитьПлан]);

  // Авторежим и ручной вход: у стоящей лимитки / стоп-входа нет TP/SL — ставим их сами по плану Digash.
  // LIMIT — прикрепляем к ордеру (сработают в момент исполнения); стоп-вход — план на графике,
  // уходит на биржу сразу после открытия позиции.
  const защитаВходаГотова = useRef(new Set<string>());
  useEffect(() => {
    if (!автовход || чужой || позиции.some((п) => п.колво)) return;
    if (тянемRef.current || правкаRef.current || ручнойВход(монета.символ)) return;
    if (планTpRef.current > 0 || планSlRef.current > 0 || планШлём.current) return;
    const вход = ордера.find((о) => {
      const р = рольОрдера(о);
      return (р === "лимит" || р === "стоп") && !о.id.startsWith("черновик-") && !((о.tp ?? 0) > 0) && !((о.sl ?? 0) > 0);
    });
    if (!вход || защитаВходаГотова.current.has(вход.id)) return;
    const цена = ценаОрдера(вход);
    const рынок = монета.цена;
    if (!(цена > 0) || !(рынок > 0)) return;
    const лонг = вход.сторона === "BUY";
    const atr = картина?.лог?.atr ?? 0;
    const сырой =
      картина?.план && картина.план.вверх === лонг
        ? { sl: картина.план.sl, tp: картина.план.tp }
        : защитаДляПозиции(лонг, цена, рынок, atr, картина?.лог?.уровень ?? null, картина?.лог?.плотность ?? null);
    // Стоп не ближе 0.4% и полуATR от входа — иначе выбьет спредом.
    const мин = Math.max((atr > 0 ? atr : цена * 0.01) * 0.5, цена * 0.004);
    const sl = округлитьЦену(лонг ? Math.min(сырой.sl, цена - мин) : Math.max(сырой.sl, цена + мин));
    const tp = округлитьЦену(лонг ? Math.max(сырой.tp, цена + мин) : Math.min(сырой.tp, цена - мин));
    if (!(sl > 0) || !(tp > 0)) return;
    защитаВходаГотова.current.add(вход.id);
    if (рольОрдера(вход) === "стоп") {
      сохранитьПлан(tp, sl);
      setОшибка(`авто: TP ${форматЦены(tp)} · SL ${форматЦены(sl)} встанут при входе`);
      return;
    }
    void (async () => {
      const ответ = await действие(
        {
          действие: "замена",
          id: вход.id,
          сторона: вход.сторона,
          позиция: вход.позиция,
          тип: "LIMIT",
          цена,
          колво: вход.колво,
          tp,
          sl,
        },
        true
      );
      if (!ответ) {
        // Не встало — рисуем план (не теряется) и пробуем снова после паузы биржи.
        сохранитьПлан(tp, sl);
        защитаВходаГотова.current.delete(вход.id);
        отложитьДоКонцаПаузы(() => undefined);
        return;
      }
      const новыйId = String(ответ.ордер?.id || вход.id);
      if (новыйId !== вход.id) {
        отметитьСнятыми([вход.id]);
        свежиеОрдера.current.set(новыйId, Date.now());
        защитаВходаГотова.current.add(новыйId);
      }
      const след = ордераRef.current.map((о) => (о.id === вход.id ? { ...о, id: новыйId, tp, sl } : о));
      ордераRef.current = след;
      setОрдера(след);
      нарисоватьЛинииRef.current();
      setОшибка(`авто: к лимитке прикреплены TP ${форматЦены(tp)} · SL ${форматЦены(sl)}`);
    })();
  }, [автовход, чужой, позиции, ордера, монета.цена, картина, действие, округлитьЦену, сохранитьПлан, повторЗащиты]);

  // Авторежим: если у позиции нет стопа или тейка — ставим их по плану Digash, без клика.
  useEffect(() => {
    if (!автовход || чужой) return;
    if (тянемRef.current || правкаRef.current || ручнойВход(монета.символ)) return;
    if (!мозгВедёт(монета.символ, "терминал")) return;
    const п = позиции[0];
    if (!п?.колво) return;
    const лонг = п.колво > 0 && !/SHORT/i.test(п.сторона);
    const естьTp = (п.tp ?? 0) > 0 || ордера.some((о) => рольОрдера(о, п.сторона) === "tp" || (о.tp ?? 0) > 0);
    const естьSl = (п.sl ?? 0) > 0 || ордера.some((о) => рольОрдера(о, п.сторона) === "sl" || (о.sl ?? 0) > 0);
    if (естьTp && естьSl) return;
    const atr = картина?.лог?.atr ?? 0;
    const рынок = монета.цена;
    if (!(рынок > 0) || !(п.средняя > 0)) return;
    const сырой =
      картина?.план && картина.план.вверх === лонг
        ? { sl: картина.план.sl, tp: картина.план.tp }
        : защитаДляПозиции(лонг, п.средняя, рынок, atr, картина?.лог?.уровень ?? null, картина?.лог?.плотность ?? null);
    const мин = Math.max((atr > 0 ? atr : рынок * 0.01) * 0.5, рынок * 0.004);
    const sl = лонг ? Math.min(сырой.sl, рынок - мин) : Math.max(сырой.sl, рынок + мин);
    const tp = лонг ? Math.max(сырой.tp, рынок + мин) : Math.min(сырой.tp, рынок - мин);
    let отмена = false;
    void дописатьЗащиту({
      режим,
      символ: монета.символ,
      лонг,
      колво: Math.abs(п.колво),
      sl: естьSl ? 0 : sl,
      tp: естьTp ? 0 : tp,
      dual: dualRef.current,
    }).then((ошибка) => {
      if (отмена || !ошибка || ошибка === "защита уже отправлена") return;
      setОшибка(ошибка);
      // На паузе снимок ничего не даст — ждём её конца и проверяем снова.
      if (биржаНаПаузе()) отложитьДоКонцаПаузы(() => undefined);
      else запроситьСнимок();
    });
    return () => {
      отмена = true;
    };
  }, [автовход, позиции, ордера, монета.символ, режим, чужой, запроситьСнимок, повторЗащиты]);

  useEffect(() => {
    нарисоватьПлотностиRef.current?.(плотности);
  }, [плотности]);

  useEffect(() => {
    if (!холст.current) return;
    let жив = true;
    setБаза12(null);
    let таймерВида = 0;
    let слойПодписей: HTMLDivElement | null = null;
    let снятьМасштаб: (() => void) | null = null;
    let снятьСлушатели: (() => void) | null = null;
    const символ = монета.символ;
    void (async () => {
      const { CandlestickSeries, ColorType, HistogramSeries, LineSeries, createChart } = await import("lightweight-charts");
      if (!жив || !холст.current) return;
      const вид = читатьВид(символ, таймфрейм);
      const chart = createChart(холст.current, {
        autoSize: true,
        layout: {
          background: { type: ColorType.Solid, color: "transparent" },
          textColor: "#8b9aab",
          fontSize: 12,
          attributionLogo: false,
        },
        grid: {
          vertLines: { color: "rgba(255,255,255,0.04)" },
          horzLines: { color: "rgba(255,255,255,0.04)" },
        },
        rightPriceScale: {
          borderVisible: false,
          scaleMargins: { top: 0.06, bottom: 0.14 },
          minimumWidth: 72,
        },
        timeScale: {
          borderVisible: false,
          timeVisible: true,
          secondsVisible: false,
          rightOffset: ОТСТУП_СПРАВА,
          barSpacing: вид?.spacing ?? 8,
          minBarSpacing: 3,
          shiftVisibleRangeOnNewBar: true,
          lockVisibleTimeRangeOnResize: true,
          tickMarkFormatter: (time: unknown) => екбМетка(Number(time)),
        },
        crosshair: { mode: 0 },
        handleScroll: { mouseWheel: true, pressedMouseMove: true, horzTouchDrag: true },
        handleScale: { mouseWheel: true, pinch: true },
      });
      const формат = точностьЦены(монета.цена);
      const свечи = chart.addSeries(CandlestickSeries, {
        upColor: "#22c55e",
        downColor: "#f43f5e",
        borderUpColor: "#22c55e",
        borderDownColor: "#f43f5e",
        wickUpColor: "#4ade80",
        wickDownColor: "#fb7185",
        priceLineVisible: true,
        lastValueVisible: true,
        priceLineWidth: 1,
        priceLineStyle: 2,
        priceFormat: { type: "price", ...формат },
      });
      const масштабСЛиквидацией = (база: () => { priceRange: { minValue: number; maxValue: number } | null } | null) => {
        const info = база();
        const защита = однаЗащита(позицииRef.current[0] ?? null, ордераRef.current, ценаRef.current);
        const цены = [защита.tp, защита.sl, планTpRef.current, планSlRef.current].filter((ц) => ц > 0);
        const диапазон = info?.priceRange;
        if (!диапазон || !цены.length) return info;
        const якорь = ценаRef.current || диапазон.maxValue;
        const размах = Math.max(диапазон.maxValue - диапазон.minValue, якорь * 0.004);
        const допуск = Math.max(размах * 0.8, якорь * 0.012);
        const близкие = цены.filter((ц) => ц >= диапазон.minValue - допуск && ц <= диапазон.maxValue + допуск);
        if (!близкие.length) return info;
        return {
          ...info,
          priceRange: {
            minValue: Math.min(диапазон.minValue, ...близкие),
            maxValue: Math.max(диапазон.maxValue, ...близкие),
          },
        };
      };
      свечи.applyOptions({ autoscaleInfoProvider: масштабСЛиквидацией });
      пересчитатьМасштабRef.current = () => {
        свечи.applyOptions({ autoscaleInfoProvider: масштабСЛиквидацией });
      };
      const объём = chart.addSeries(HistogramSeries, {
        priceFormat: { type: "volume" },
        priceScaleId: "volume",
        lastValueVisible: false,
        priceLineVisible: false,
      });
      chart.priceScale("volume").applyOptions({ scaleMargins: { top: 0.86, bottom: 0 }, borderVisible: false });
      const серииУровней = [0, 1, 2, 3, 4, 5].map(() =>
        chart.addSeries(LineSeries, {
          color: "rgba(148,163,184,0.85)",
          lineWidth: 1,
          lastValueVisible: false,
          priceLineVisible: false,
          crosshairMarkerVisible: false,
          pointMarkersVisible: false,
          autoscaleInfoProvider: () => null,
        })
      );
      const серииНаклонов = Array.from({ length: НАКЛОНОВ_НА_ГРАФИКЕ }, () =>
        chart.addSeries(LineSeries, {
          color: "rgba(251,146,60,0.9)",
          lineWidth: 2,
          lineStyle: 2,
          lastValueVisible: false,
          priceLineVisible: false,
          crosshairMarkerVisible: false,
          pointMarkersVisible: false,
          autoscaleInfoProvider: () => null,
        })
      );
      const серииПлотностей = Array.from({ length: ПЛОТНОСТЕЙ_НА_ГРАФИКЕ }, () =>
        chart.addSeries(LineSeries, {
          color: "#c084fc",
          lineWidth: 2,
          lastValueVisible: false,
          priceLineVisible: false,
          crosshairMarkerVisible: false,
          pointMarkersVisible: false,
        })
      );
      слойПодписей = document.createElement("div");
      слойПодписей.className = "плотности-подпись-слой";
      холст.current.appendChild(слойПодписей);
      const слойЛиквЭл = document.createElement("div");
      слойЛиквЭл.className = "ликв-слой";
      холст.current.appendChild(слойЛиквЭл);
      const обновитьЛикв = () => {
        if (!жив) return;
        слойЛиквЭл.replaceChildren();
        const ширина = холст.current?.clientWidth ?? 0;
        const высота = (холст.current?.clientHeight ?? 0) - chart.timeScale().height();
        const шкала = chart.priceScale("right").width();
        for (const п of позицииRef.current) {
          if (!(п.ликвидация > 0)) continue;
          const сырой = свечи.priceToCoordinate(п.ликвидация);
          if (сырой == null || !(высота > 0)) continue;
          // За краем видимой цены — прижимаем к краю со стрелкой, уровень не пропадает.
          const выше = сырой < 8;
          const ниже = сырой > высота - 8;
          const y = выше ? 8 : ниже ? высота - 8 : сырой;
          const полоса = document.createElement("div");
          полоса.className = выше || ниже ? "ликв-полоса ликв-за-краем" : "ликв-полоса";
          полоса.style.top = `${Math.round(y)}px`;
          полоса.style.width = `${Math.max(0, ширина - шкала)}px`;
          const подпись = document.createElement("span");
          подпись.textContent = `${выше ? "↑ " : ниже ? "↓ " : ""}Ликвидация ${форматЦены(п.ликвидация)}`;
          if (y < 18) подпись.className = "ликв-подпись-низ";
          полоса.appendChild(подпись);
          слойЛиквЭл.appendChild(полоса);
        }
      };
      let кадрЛикв = 0;
      const наМасштаб = () => {
        if (кадрЛикв) return;
        кадрЛикв = window.requestAnimationFrame(() => {
          кадрЛикв = 0;
          обновитьЛикв();
        });
      };
      показатьЛиквRef.current = обновитьЛикв;
      chart.timeScale().subscribeVisibleLogicalRangeChange(наМасштаб);
      const холстЛикв = холст.current;
      холстЛикв.addEventListener("wheel", наМасштаб, { passive: true });
      холстЛикв.addEventListener("pointermove", наМасштаб);
      снятьМасштаб = () => {
        if (кадрЛикв) window.cancelAnimationFrame(кадрЛикв);
        chart.timeScale().unsubscribeVisibleLogicalRangeChange(наМасштаб);
        холстЛикв.removeEventListener("wheel", наМасштаб);
        холстЛикв.removeEventListener("pointermove", наМасштаб);
        слойЛиквЭл.remove();
        показатьЛиквRef.current = () => {};
        пересчитатьМасштабRef.current = () => {};
      };
      нарисоватьЛинииRef.current();
      chartRef.current = chart;
      свечиRef.current = свечи;

      type БарСвечи = { time: UTC; open: number; high: number; low: number; close: number };
      type БарОбъёма = { time: UTC; value: number; color: string };
      const рядСвечей: БарСвечи[] = [];
      const рядОбъёма: БарОбъёма[] = [];
      let грузимИсторию = false;
      let естьЕщё = true;
      let видГотов = false;

      const вБар = (с: Свеча) => {
        const time = Math.floor(какМс(с.время) / 1000) as UTC;
        return {
          свеча: { time, open: с.открытие, high: с.максимум, low: с.минимум, close: с.закрытие },
          объём: { time, value: с.объём, color: с.закрытие >= с.открытие ? "rgba(34,197,94,0.4)" : "rgba(244,63,94,0.4)" },
        };
      };

      const закрепить12 = (бары: { time: number; close: number }[]) => {
        const база = базаЗа12Часов(бары);
        if (база && жив) setБаза12(база);
      };

      const применитьВид = () => {
        const шкала = chart.timeScale();
        const spacing = вид && вид.spacing >= 3 && вид.spacing <= 40 ? вид.spacing : 8;
        шкала.applyOptions({ rightOffset: ОТСТУП_СПРАВА, barSpacing: spacing });
        const n = рядСвечей.length;
        const поз = вид?.позиция;
        if (typeof поз === "number" && поз > -n && поз < n + 40) шкала.scrollToPosition(поз, false);
        else шкала.scrollToRealTime();
        const vis = шкала.getVisibleLogicalRange();
        if (!vis || vis.to - vis.from < 12 || vis.to < 1) шкала.scrollToRealTime();
      };

      const сохранитьВид = () => {
        if (!жив) return;
        писатьВид(символ, таймфрейм, { spacing: chart.timeScale().options().barSpacing, позиция: chart.timeScale().scrollPosition() });
      };

      let меткаУровней: UTC | null = null;
      const нарисоватьУровни = () => {
        уровниПерерисовать.current = нарисоватьУровни;
        if (!жив) return;
        const данные = свечи.data() as БарУровня[];
        const бары = данные.length ? данные : рядСвечей;
        const конец = бары[бары.length - 1]?.time;
        меткаУровней = конец ?? null;
        const окно = бары.slice(-ОКНО_МОЗГА);
        const рабочий = выбратьРабочийУровень(окно, `${монета.символ}:${таймфрейм}`);
        const уровни = рабочий.горизонты;
        const наклоны = рабочий.наклоны;
        const дляСтакана: ЛинияСтакана[] = [];
        for (const у of уровни) {
          if (!конец || Number(у.time) >= Number(конец)) continue;
          дляСтакана.push({
            цена: у.price,
            цвет: у.kind === "high" ? "rgba(251,113,133,0.9)" : "rgba(52,211,153,0.92)",
            подпись: у.kind === "high" ? "ур ▲" : "ур ▼",
          });
        }
        for (let i = 0; i < серииУровней.length; i += 1) {
          const у = уровни[i];
          const серия = серииУровней[i];
          if (!у || !конец || Number(у.time) >= Number(конец)) {
            серия.setData([]);
            continue;
          }
          серия.applyOptions({ color: у.kind === "high" ? "rgba(251,113,133,0.9)" : "rgba(52,211,153,0.92)", lineWidth: 2 });
          серия.setData([
            { time: у.time, value: у.price },
            { time: конец, value: у.price },
          ]);
        }
        for (let i = 0; i < НАКЛОНОВ_НА_ГРАФИКЕ; i += 1) {
          const н = наклоны[i];
          const серия = серииНаклонов[i];
          const барСтарта = окно[н?.i0 ?? -1];
          const барКонца = окно[окно.length - 1];
          if (!н || !барСтарта || !барКонца) {
            серия.setData([]);
            continue;
          }
          const время = (сырое: unknown) => {
            const n = Number(сырое);
            return (n > 10_000_000_000 ? Math.floor(n / 1000) : Math.floor(n)) as UTC;
          };
          серия.applyOptions({
            color: н.kind === "high" ? "rgba(251,146,60,0.92)" : "rgba(45,212,191,0.92)",
            // Живая линия сплошная, пробитая — пунктир до точки пробоя.
            lineStyle: н.пробит ? 2 : 0,
          });
          const сейчас = н.p0 + н.slope * (окно.length - 1 - н.i0);
          серия.setData([
            { time: время(барСтарта.time), value: н.p0 },
            { time: время(барКонца.time), value: сейчас },
          ]);
          // Живая наклонка — на стакан её текущую цену (у актуальной свечи).
          if (!н.пробит && сейчас > 0) {
            дляСтакана.push({
              цена: сейчас,
              цвет: н.kind === "high" ? "rgba(251,146,60,0.92)" : "rgba(45,212,191,0.92)",
              подпись: "накл",
              пунктир: true,
            });
          }
        }
        уровниГрафика.current = дляСтакана;
      };

      let текущиеПлотности: { цена: number; объёмUsdt: number; сторона?: "bid" | "ask" }[] = [];
      let отпечатокСтакана = "";
      // setData линий плотностей синхронно шлёт «сдвиг вида», а он снова рисует плотности — без флага стек переполняется.
      let рисуемПлотности = false;
      const нарисоватьПлотности = (плотности?: { цена: number; объёмUsdt: number; сторона?: "bid" | "ask" }[]) => {
        if (!жив || рисуемПлотности) return;
        рисуемПлотности = true;
        try {
          нарисоватьПлотностиСразу(плотности);
        } finally {
          рисуемПлотности = false;
        }
      };
      const нарисоватьПлотностиСразу = (плотности?: { цена: number; объёмUsdt: number; сторона?: "bid" | "ask" }[]) => {
        let свежийСтакан = false;
        if (плотности) {
          текущиеПлотности = плотности;
          const отп = плотности.map((п) => `${п.цена.toFixed(8)}:${Math.round(п.объёмUsdt)}:${п.сторона ?? ""}`).join("|");
          свежийСтакан = отп !== отпечатокСтакана;
          if (свежийСтакан) отпечатокСтакана = отп;
        }
        const данные = свечи.data() as БарУровня[];
        const бары = данные.length ? данные : рядСвечей;
        const начало = бары[0]?.time;
        const конец = бары[бары.length - 1]?.time;
        const метка = бары[Math.max(0, бары.length - 8)]?.time ?? конец;
        const рабочийПл = выбратьРабочийУровень(бары.slice(-ОКНО_МОЗГА), `${монета.символ}:${таймфрейм}`);
        const топ = плотностиУЛинии(
          текущиеПлотности,
          ценаРабочегоУровня(рабочийПл),
          среднийХод(бары.slice(-48) as Parameters<typeof среднийХод>[0])
        );
        const сильнейшая = топ[0];
        плотностиГрафика.current = топ.map((п) => {
          const круглая = круглаяЦена(п.цена);
          return {
            цена: п.цена,
            цвет: круглая === "фигура" ? "#fbbf24" : круглая === "половина" ? "#fcd34d" : п === сильнейшая ? "#e9d5ff" : "#c084fc",
            подпись: `${круглая === "фигура" ? "● " : круглая === "половина" ? "◦ " : ""}${форматПлотности(п.объёмUsdt)}`,
            толщина: п === сильнейшая || круглая === "фигура" ? 3 : 2,
          };
        });
        const итог = думать({
          символ: монета.символ,
          источник: "терминал",
          таймфрейм,
          бары,
          объём: объём.data() as readonly { time: number; value: number }[],
          плотности: топ,
          цена: ценаRef.current,
          свежийСтакан,
        });
        if (итог) setКартина((было) =>
          было?.текст === итог.текст &&
          было.тон === итог.тон &&
          было.показывать === итог.показывать &&
          было.входЕсть === итог.входЕсть &&
          было.входPct === итог.входPct &&
          было.сценарий === итог.сценарий
            ? было
            : итог
        );
        if (слойПодписей) слойПодписей.replaceChildren();
        for (const серия of серииПлотностей) серия.setData([]);
        if (!начало || !конец || Number(начало) >= Number(конец)) return;
        const видимый = chart.timeScale().getVisibleLogicalRange();
        const ширинаХолста = холст.current?.clientWidth ?? 0;
        const точки = топ
          .map((п) => {
            const y = свечи.priceToCoordinate(п.цена);
            return y == null ? null : { п, y };
          })
          .filter((т): т is { п: { цена: number; объёмUsdt: number }; y: number } => Boolean(т))
          .sort((а, б) => а.y - б.y);
        const максОбъём = Math.max(0, ...точки.map((т) => т.п.объёмUsdt));
        for (let i = 0; i < точки.length; i += 1) {
          const серия = серииПлотностей[i];
          if (!серия) break;
          const сильнейшая = точки[i].п.объёмUsdt === максОбъём;
          const круглая = круглаяЦена(точки[i].п.цена);
          серия.applyOptions({
            lineWidth: сильнейшая || круглая === "фигура" ? 3 : 2,
            color: круглая === "фигура" ? "#fbbf24" : круглая === "половина" ? "#fcd34d" : сильнейшая ? "#e9d5ff" : "#c084fc",
          });
          серия.setData([
            { time: начало, value: точки[i].п.цена },
            { time: конец, value: точки[i].п.цена },
          ]);
          const доля = 0.42 + i * 0.18;
          const logical = видимый ? видимый.from + (видимый.to - видимый.from) * доля : null;
          let x = logical != null ? chart.timeScale().logicalToCoordinate(logical) : null;
          if (x == null && метка) x = chart.timeScale().timeToCoordinate(метка);
          if (x == null || !слойПодписей) continue;
          if (ширинаХолста > 40) x = Math.max(36, Math.min(ширинаХолста - 8, x));
          const подпись = document.createElement("div");
          const круглаяМетка = круглаяЦена(точки[i].п.цена);
          подпись.className = `плотность-метка${круглаяМетка === "фигура" ? " круглая" : круглаяМетка === "половина" ? " круглая половина" : ""}`;
          подпись.textContent = `${круглаяМетка === "фигура" ? "● " : круглаяМетка === "половина" ? "◦ " : ""}${форматПлотности(точки[i].п.объёмUsdt)}`;
          if (круглаяМетка) подпись.title = круглаяМетка === "фигура" ? "плотность на круглой фигуре" : "плотность на половине круга";
          подпись.style.left = `${Math.round(x)}px`;
          подпись.style.top = `${Math.round(точки[i].y)}px`;
          слойПодписей.appendChild(подпись);
        }
      };

      const обновитьПлотности = () => {
        if (!жив) return;
        нарисоватьПлотности(плотностиRef.current);
      };
      нарисоватьПлотностиRef.current = нарисоватьПлотности;

      const догрузитьИсторию = async () => {
        if (!жив || грузимИсторию || !естьЕщё || рядСвечей.length === 0) return;
        грузимИсторию = true;
        const до = Number(рядСвечей[0].time) * 1000;
        try {
          const ответ = await fetch(`/api/svechi?символ=${символ}&таймфрейм=${таймфрейм}&режим=${режим}&лимит=1000&срочно=1&до=${до}`, { cache: "no-store" });
          const json = await ответ.json();
          if (!жив || json.ошибка) return;
          const старше = ((json.свечи as Свеча[]) ?? []).map(вБар).filter((б) => б.свеча.time < рядСвечей[0].time);
          естьЕщё = Boolean(json.естьЕщё) && старше.length > 0;
          if (!старше.length) return;
          const было = chart.timeScale().getVisibleLogicalRange();
          рядСвечей.unshift(...старше.map((б) => б.свеча));
          рядОбъёма.unshift(...старше.map((б) => б.объём));
          свечи.setData(рядСвечей);
          объём.setData(рядОбъёма);
          закрепить12(рядСвечей);
          нарисоватьУровни();
          нарисоватьПлотности();
          if (было) chart.timeScale().setVisibleLogicalRange({ from: было.from + старше.length, to: было.to + старше.length });
        } finally {
          грузимИсторию = false;
        }
      };

      const наСдвиг = (диапазон: { from: number; to: number } | null) => {
        if (!диапазон || !видГотов) return;
        window.clearTimeout(таймерВида);
        таймерВида = window.setTimeout(сохранитьВид, 280);
        нарисоватьПлотности();
        const сведения = свечи.barsInLogicalRange(диапазон);
        if (сведения && сведения.barsBefore < 12 && сведения.barsAfter > 5) void догрузитьИсторию();
      };

      if (стартСвечи.length) {
        for (const бар of стартСвечи) {
          рядСвечей.push({ time: бар.time as UTC, open: бар.open, high: бар.high, low: бар.low, close: бар.close });
        }
        for (const бар of стартОбъём) {
          рядОбъёма.push({ time: бар.time as UTC, value: бар.value, color: бар.color ?? "rgba(148,163,184,0.35)" });
        }
        свечи.setData(рядСвечей);
        объём.setData(рядОбъёма);
        применитьВид();
        закрепить12(рядСвечей);
      }

      const ответ = await fetch(`/api/svechi?символ=${символ}&таймфрейм=${таймфрейм}&режим=${режим}&лимит=1200&срочно=1`, { cache: "no-store" });
      const json = await ответ.json();
      if (!жив) return;
      if (!json.ошибка) {
        рядСвечей.length = 0;
        рядОбъёма.length = 0;
        for (const с of (json.свечи as Свеча[]) ?? []) {
          const б = вБар(с);
          рядСвечей.push(б.свеча);
          рядОбъёма.push(б.объём);
        }
        свечи.setData(рядСвечей);
        объём.setData(рядОбъёма);
        закрепить12(рядСвечей);
        нарисоватьУровни();
        применитьВид();
      }
      chart.timeScale().subscribeVisibleLogicalRangeChange(наСдвиг);
      let картинаТаймер = 0;
      const освежитьКартину = () => {
        const сейчас = Date.now();
        if (сейчас - картинаТаймер < 350) return;
        картинаТаймер = сейчас;
        const данные = свечи.data() as БарУровня[];
        const барыКартины = данные.length ? данные : рядСвечей;
        const итог = думать({
          символ: монета.символ,
          источник: "терминал",
          таймфрейм,
          бары: барыКартины,
          объём: объём.data() as readonly { time: number; value: number }[],
          плотности: плотностиУЛинии(
            текущиеПлотности,
            ценаРабочегоУровня(выбратьРабочийУровень(барыКартины.slice(-ОКНО_МОЗГА), `${монета.символ}:${таймфрейм}`)),
            среднийХод(барыКартины.slice(-48) as Parameters<typeof среднийХод>[0])
          ),
          цена: ценаRef.current,
          свежийСтакан: false,
        });
        if (итог) setКартина((было) =>
          было?.текст === итог.текст &&
          было.тон === итог.тон &&
          было.показывать === итог.показывать &&
          было.входЕсть === итог.входЕсть &&
          было.входPct === итог.входPct &&
          было.сценарий === итог.сценарий
            ? было
            : итог
        );
      };
      свечи.subscribeDataChanged((scope) => {
        if (!жив || scope === "full") return;
        const last = свечи.data().at(-1) as БарУровня | undefined;
        if (!last) return;
        if (last.time !== меткаУровней) {
          нарисоватьУровни();
          нарисоватьПлотности();
          return;
        }
        освежитьКартину();
      });
      освежитьКартину();
      window.setTimeout(() => {
        if (жив) видГотов = true;
      }, 80);

      const последняя = рядСвечей[рядСвечей.length - 1];
      const бар: ЖивойБар | null = последняя
        ? { time: последняя.time, open: последняя.open, high: последняя.high, low: последняя.low, close: последняя.close, volume: рядОбъёма[рядОбъёма.length - 1]?.value ?? 0 }
        : null;
      onСерия(символ, свечи, объём, бар, ключСерии);
      нарисоватьЛинииRef.current();
      обновитьПлотности();

      const найтиОрдерУ = (y: number) => {
        type Найден = { id: string; роль: РольЛинии; цена: number; план?: boolean; вложен?: string; dist: number };
        const кандидаты: Найден[] = [];
        const сторонаПозиции = позицииRef.current[0]?.сторона;
        const естьПозиция = позицииRef.current.some((п) => п.колво);
        const учесть = (id: string, роль: РольЛинии, цена: number, план: boolean, вложен?: string) => {
          if (!(цена > 0)) return;
          const cy = свечи.priceToCoordinate(цена);
          if (cy == null) return;
          const dist = Math.abs(cy - y);
          if (dist <= ПОРОГ_PX) кандидаты.push({ id, роль, цена, план, вложен, dist });
        };
        for (const о of ордераRef.current) {
          const роль = рольОрдера(о, сторонаПозиции);
          if (роль === "другое") continue;
          учесть(о.id, роль, ценаОрдера(о), false);
          if (роль === "лимит" && !естьПозиция) {
            if ((о.tp ?? 0) > 0) учесть(`влож-tp-${о.id}`, "tp", о.tp as number, false, о.id);
            if ((о.sl ?? 0) > 0) учесть(`влож-sl-${о.id}`, "sl", о.sl as number, false, о.id);
          }
        }
        учесть("plan-tp", "tp", планTpRef.current, true);
        учесть("plan-sl", "sl", планSlRef.current, true);
        if (!кандидаты.length) return null;
        кандидаты.sort((а, б) => а.dist - б.dist);
        return кандидаты[0];
      };

      const ценаПоY = (y: number) => {
        const высота = холст.current?.clientHeight ?? 0;
        const yClamp = высота > 8 ? Math.max(4, Math.min(высота - 4, y)) : y;
        const сырая = свечи.coordinateToPrice(yClamp);
        if (сырая == null) return null;
        const шаг = спекаRef.current.шагЦены || точностьЦены(монета.цена).minMove;
        return округлить(сырая, шаг);
      };

      const базаСейчас = () => {
        const тянем = тянемRef.current;
        if (тянем && (тянем.роль === "лимит" || тянем.роль === "стоп")) return тянем.цена;
        return базаВхода(позицииRef.current, ордераRef.current, ценаRef.current);
      };

      const подписьРоли = (роль: "лимит" | "tp" | "sl" | "стоп", цена: number) => {
        const база = базаСейчас();
        if (роль === "tp") return подписьTpSl("tp", цена, база);
        if (роль === "sl") return подписьTpSl("sl", цена, база);
        if (роль === "стоп") return `Stop ${форматЦены(цена)}`;
        return `L ${форматЦены(цена)}`;
      };

      const обновитьМеткуКурсора = (x: number, y: number, текст?: string) => {
        if (!меткаКурсораRef.current) return;
        меткаКурсораRef.current.style.transform = `translate(${Math.round(x + 14)}px, ${Math.round(y + 12)}px)`;
        меткаКурсораRef.current.style.opacity = "1";
        меткаКурсораRef.current.textContent = текст ?? ПОДПИСЬ_ШАГА[шагКликовRef.current];
        меткаКурсораRef.current.dataset.drag = текст ? "1" : "0";
      };

      const холстЭл = холст.current;
      const метка = document.createElement("div");
      метка.className = "терминал-курсор";
      метка.textContent = ПОДПИСЬ_ШАГА[шагКликовRef.current];
      холстЭл.appendChild(метка);
      меткаКурсораRef.current = метка;

      const наDown = (e: PointerEvent) => {
        if (e.button !== 0) return;
        const rect = холстЭл.getBoundingClientRect();
        const y = e.clientY - rect.top;
        const найден = найтиОрдерУ(y);
        if (!найден) return;
        e.preventDefault();
        e.stopPropagation();
        тянемRef.current = { id: найден.id, роль: найден.роль, цена: найден.цена, план: найден.план, вложен: найден.вложен, старт: найден.цена };
        пропускКлика.current = true;
        холстЭл.setPointerCapture(e.pointerId);
        chart.applyOptions({ handleScroll: { pressedMouseMove: false, horzTouchDrag: false }, handleScale: { axisPressedMouseMove: false } });
        линииRef.current.get(ключЛинииТяги(найден))?.applyOptions({
          lineWidth: 3,
          title: подписьРоли(найден.роль, найден.цена),
        });
        обновитьМеткуКурсора(e.clientX - rect.left, y, подписьРоли(найден.роль, найден.цена));
      };
      const наMove = (e: PointerEvent) => {
        const rect = холстЭл.getBoundingClientRect();
        const x = e.clientX - rect.left;
        const y = e.clientY - rect.top;
        const тянем = тянемRef.current;
        if (!тянем) {
          обновитьМеткуКурсора(x, y);
          return;
        }
        e.preventDefault();
        const цена = ценаПоY(y);
        if (цена == null) return;
        тянем.цена = цена;
        if (тянем.план) {
          if (тянем.роль === "tp") планTpRef.current = цена;
          else if (тянем.роль === "sl") планSlRef.current = цена;
        }
        const подпись = подписьРоли(тянем.роль, цена);
        const ключЛинии = ключЛинииТяги(тянем);
        let линия = линииRef.current.get(ключЛинии);
        // Если линию снёс тик перерисовки — сразу восстанавливаем.
        if (!линия && свечиRef.current) {
          const цвет =
            тянем.роль === "tp" ? (тянем.план ? "#86efac" : "#22c55e") : тянем.роль === "sl" ? (тянем.план ? "#fda4af" : "#f43f5e") : "#38bdf8";
          линия = свечиRef.current.createPriceLine({
            price: цена,
            color: цвет,
            title: подпись,
            lineWidth: 3,
            lineStyle: тянем.план ? 1 : 2,
            axisLabelVisible: true,
            axisLabelColor: цвет,
            axisLabelTextColor: "#071018",
          });
          линииRef.current.set(ключЛинии, линия);
        } else {
          линия?.applyOptions({ price: цена, title: подпись, lineWidth: 3 });
        }
        обновитьМеткуКурсора(x, y, подпись);

        // Обновляем % на остальных TP/SL при движении входа.
        if (тянем.роль === "лимит" || тянем.роль === "стоп") {
          const база = цена;
          if (планTpRef.current > 0) линииRef.current.get("plan-tp")?.applyOptions({ title: подписьTpSl("tp", планTpRef.current, база) });
          if (планSlRef.current > 0) линииRef.current.get("plan-sl")?.applyOptions({ title: подписьTpSl("sl", планSlRef.current, база) });
          const сторонаПоз = позицииRef.current[0]?.сторона;
          const защ = однаЗащита(позицииRef.current[0] ?? null, ордераRef.current, ценаRef.current);
          if (защ.tp > 0) линииRef.current.get("защита-tp")?.applyOptions({ title: подписьTpSl("tp", защ.tp, база) });
          if (защ.sl > 0) линииRef.current.get("защита-sl")?.applyOptions({ title: подписьTpSl("sl", защ.sl, база) });
          const свой = ордераRef.current.find((о) => о.id === тянем.id && рольОрдера(о, сторонаПоз) === "лимит");
          if ((свой?.tp ?? 0) > 0) линииRef.current.get(`влож-tp-${тянем.id}`)?.applyOptions({ title: подписьTpSl("tp", свой!.tp!, база) });
          if ((свой?.sl ?? 0) > 0) линииRef.current.get(`влож-sl-${тянем.id}`)?.applyOptions({ title: подписьTpSl("sl", свой!.sl!, база) });
        }
      };
      const наUp = (e: PointerEvent) => {
        const тянем = тянемRef.current;
        if (!тянем) return;
        const rect = холстЭл.getBoundingClientRect();
        const цена = ценаПоY(e.clientY - rect.top) ?? тянем.цена;
        const id = тянем.id;
        const роль = тянем.роль;
        const план = тянем.план;
        const вложен = тянем.вложен;
        const старт = тянем.старт;
        тянем.цена = цена;
        const шаг = спекаRef.current.шагЦены || 10 ** -Math.max(0, спекаRef.current.точностьЦены || 6);
        const ценаШаг = округлить(цена, шаг);
        const безСдвига = Math.abs(ценаШаг - старт) < шаг * 0.5 + 1e-12;
        const вернутьГрафик = () => {
          chart.applyOptions({ handleScroll: { pressedMouseMove: true, horzTouchDrag: true }, handleScale: { axisPressedMouseMove: true } });
          обновитьМеткуКурсора(e.clientX - rect.left, e.clientY - rect.top);
          window.setTimeout(() => {
            пропускКлика.current = false;
          }, 400);
        };
        if (вложен) {
          const лимит = ордераRef.current.find((о) => о.id === вложен);
          if (лимит && !безСдвига) {
            const tp = роль === "tp" ? ценаШаг : Number(лимит.tp ?? 0);
            const sl = роль === "sl" ? ценаШаг : Number(лимит.sl ?? 0);
            const след = ордераRef.current.map((о) => (о.id === вложен ? { ...о, tp: tp || undefined, sl: sl || undefined } : о));
            ордераRef.current = след;
            setОрдера(след);
            тянемRef.current = null;
            нарисоватьЛинииRef.current();
            заменитьВложенныеRef.current(вложен, tp, sl);
          } else {
            тянемRef.current = null;
            нарисоватьЛинииRef.current();
          }
          вернутьГрафик();
          return;
        }
        let отказ = "";
        if (!безСдвига && !план) {
          const ордер = ордераRef.current.find((о) => о.id === id);
          if (ордер) отказ = проверитьПерестановку(роль, ценаШаг, ордер.сторона);
        }
        if (!безСдвига && план && позицииRef.current[0] && (роль === "tp" || роль === "sl")) {
          const лонг = позицииRef.current[0].колво > 0 && !/SHORT/i.test(позицииRef.current[0].сторона);
          отказ = проверкаTpSlРынок(роль, ценаШаг, лонг);
        }
        if (отказ) {
          setОшибка(отказ);
          тянемRef.current = null;
          нарисоватьЛинииRef.current();
          chart.applyOptions({ handleScroll: { pressedMouseMove: true, horzTouchDrag: true }, handleScale: { axisPressedMouseMove: true } });
          обновитьМеткуКурсора(e.clientX - rect.left, e.clientY - rect.top);
          window.setTimeout(() => {
            пропускКлика.current = false;
          }, 400);
          return;
        }
        if (план) {
          if (роль === "tp") сохранитьПланRef.current(ценаШаг, планSlRef.current);
          else if (роль === "sl") сохранитьПланRef.current(планTpRef.current, ценаШаг);
        } else {
          const след = ордераRef.current.map((о) =>
            о.id === id
              ? { ...о, цена: роль === "лимит" ? ценаШаг : о.цена, стоп: роль === "лимит" ? о.стоп : ценаШаг }
              : о
          );
          ордераRef.current = след;
          setОрдера(след);
        }
        тянемRef.current = null;
        нарисоватьЛинииRef.current();
        if (!безСдвига) {
          if (план) {
            if (позицииRef.current[0]) void выставитьЗащитуRef.current(роль === "tp" ? "tp" : "sl", ценаШаг);
          } else {
            отправитьЗаменуRef.current(id, ценаШаг, роль);
          }
        }
        chart.applyOptions({ handleScroll: { pressedMouseMove: true, horzTouchDrag: true }, handleScale: { axisPressedMouseMove: true } });
        обновитьМеткуКурсора(e.clientX - rect.left, e.clientY - rect.top);
        window.setTimeout(() => {
          пропускКлика.current = false;
        }, 400);
      };
      const наКонтекст = (e: MouseEvent) => {
        const rect = холстЭл.getBoundingClientRect();
        const найден = найтиОрдерУ(e.clientY - rect.top);
        if (!найден) return;
        e.preventDefault();
        if (найден.план) {
          if (найден.роль === "tp") сохранитьПланRef.current(0, планSlRef.current);
          else сохранитьПланRef.current(планTpRef.current, 0);
          нарисоватьЛинииRef.current();
          return;
        }
        if (найден.вложен) {
          const лимит = ордераRef.current.find((о) => о.id === найден.вложен);
          if (лимит) {
            заменитьВложенныеRef.current(
              найден.вложен,
              найден.роль === "tp" ? 0 : Number(лимит.tp ?? 0),
              найден.роль === "sl" ? 0 : Number(лимит.sl ?? 0)
            );
          }
          return;
        }
        void отменитьRef.current(найден.id);
      };
      const наLeave = () => {
        if (тянемRef.current) return;
        if (меткаКурсораRef.current) меткаКурсораRef.current.style.opacity = "0";
      };

      холстЭл.addEventListener("pointerdown", наDown, true);
      холстЭл.addEventListener("pointermove", наMove);
      холстЭл.addEventListener("pointerup", наUp);
      холстЭл.addEventListener("pointercancel", наUp);
      холстЭл.addEventListener("pointerleave", наLeave);
      холстЭл.addEventListener("contextmenu", наКонтекст);
      снятьСлушатели = () => {
        холстЭл.removeEventListener("pointerdown", наDown, true);
        холстЭл.removeEventListener("pointermove", наMove);
        холстЭл.removeEventListener("pointerup", наUp);
        холстЭл.removeEventListener("pointercancel", наUp);
        холстЭл.removeEventListener("pointerleave", наLeave);
        холстЭл.removeEventListener("contextmenu", наКонтекст);
        метка.remove();
        if (меткаКурсораRef.current === метка) меткаКурсораRef.current = null;
      };

      chart.subscribeCrosshairMove((param) => {
        if (!param.point || param.point.y < 0) курсорСтакана.current = null;
        else {
          const сырая = свечи.coordinateToPrice(param.point.y);
          курсорСтакана.current = сырая == null ? null : Number(сырая);
        }
        кадрСтакана.current?.();
      });

      chart.subscribeClick((param) => {
        if (пропускКлика.current || тянемRef.current) return;
        if (!param.point) return;
        // Ровно та цена, что под курсором, только к шагу цены биржи — без прилипания к плотностям.
        const сырая = свечи.coordinateToPrice(param.point.y);
        if (сырая == null || !(Number(сырая) > 0)) return;
        const цена = округлить(Number(сырая), спекаRef.current.шагЦены || точностьЦены(монета.цена).minMove);
        const ev = param.sourceEvent;
        if (ev?.shiftKey) {
          void выставитьЗащитуRef.current("sl", цена);
          return;
        }
        if (ev?.ctrlKey || ev?.metaKey) {
          void выставитьЗащитуRef.current("tp", цена);
          return;
        }
        const шаг = шагКликовRef.current;
        if (шаг === "tp" || шаг === "sl") void выставитьЗащитуRef.current(шаг, цена);
        else {
          const нужно = неХватаетRef.current();
          if (нужно) void выставитьЗащитуRef.current(нужно, цена);
          else void выставитьЛимитRef.current(цена);
        }
      });
    })();
    return () => {
      жив = false;
      нарисоватьПлотностиRef.current = null;
      снятьСлушатели?.();
      снятьМасштаб?.();
      window.clearTimeout(таймерВида);
      слойПодписей?.remove();
      for (const линия of линииRef.current.values()) {
        try {
          свечиRef.current?.removePriceLine(линия);
        } catch {
          /* */
        }
      }
      линииRef.current.clear();
      try {
        const chart = chartRef.current;
        if (chart) писатьВид(символ, таймфрейм, { spacing: chart.timeScale().options().barSpacing, позиция: chart.timeScale().scrollPosition() });
      } catch {
        /* */
      }
      onСерия(символ, null, null, null, ключСерии);
      chartRef.current?.remove();
      chartRef.current = null;
      свечиRef.current = null;
    };
  }, [монета.символ, таймфрейм, режим, onСерия, ключСерии]);

  const livePnl = позиция ? pnlПозиции(позиция, монета.цена) : 0;
  const liveМаржа = позиция ? маржа(позиция) : 0;
  const livePct = liveМаржа > 0 ? (livePnl / liveМаржа) * 100 : 0;
  const лонг = позиция ? позиция.колво > 0 && !/SHORT/i.test(позиция.сторона) : true;

  return (
    <div className="терминал" role="dialog" aria-label="торговый график" data-сенсор={сенсор ? "true" : "false"}>
      {сенсор ? (
        <div className="терминал-поверни" role="alertdialog" aria-label="поверните телефон">
          <div className="терминал-поверни-значок" aria-hidden="true">⟳</div>
          <div className="терминал-поверни-текст">Поверните телефон горизонтально</div>
          <div className="терминал-поверни-подпись">Терминал на смартфоне работает в горизонтальном режиме: график, стакан и ордера — как на ПК.</div>
          <div className="терминал-поверни-кнопки">
            <button type="button" className="терминал-кнопка" data-on="true" onClick={() => void войтиГоризонтально()}>
              Повернуть
            </button>
            <button type="button" className="терминал-кнопка" onClick={onЗакрыть}>
              Закрыть
            </button>
          </div>
        </div>
      ) : null}
      <header className="терминал-шапка">
        <div className="терминал-верх">
          <div className="терминал-имя">
            <div className="терминал-тикер">{имя}</div>
            <div className={`терминал-цена числа ${изм12 == null ? "text-slate-200" : изм12 >= 0 ? "text-emerald-400" : "text-rose-400"}`}>{форматЦены(монета.цена)}</div>
            <div className={`терминал-изм числа ${изм12 == null ? "text-slate-500" : цветИзм(изм12)}`} title="изменение за 12 часов">{изм12 == null ? "—" : `${изм12.toFixed(2)}%`}</div>
          </div>
          <span className="шапка-черта" aria-hidden="true" />
          <div className="терминал-статы числа">
            <span><em>Об</em> {форматЧисла(монета.оборотUsdt)}</span>
            <span><em>Вол</em> {монета.волатильность.toFixed(2)}%</span>
            <span><em>Корр</em> <b className={Math.abs(монета.корреляцияBtc) < 0.45 ? "text-emerald-400" : ""}>{монета.корреляцияBtc.toFixed(2)}</b></span>
          </div>
          {позиция ? (
            <div className="терминал-позиция">
              <span className={livePnl >= 0 ? "text-emerald-400" : "text-rose-400"}>
                {лонг ? "Long" : "Short"} {Math.abs(позиция.колво)} · {форматPnl(livePnl)} USDT ({форматPnl(livePct)}%)
              </span>
              <button className="терминал-х" aria-label="закрыть позицию" title="Закрыть позицию" onClick={() => void закрытьПозицию(позиция)}>
                ✕
              </button>
            </div>
          ) : null}
          <div className="терминал-действия">
            <div className="терминал-тф">
              {ТАЙМФРЕЙМЫ.map((тф) => (
                <button key={тф} className="тф" data-on={таймфрейм === тф} onClick={() => onТаймфрейм(тф)}>
                  {тф}
                </button>
              ))}
            </div>
            <span
              className="терминал-таймер"
              data-urgent={остатокСвечи <= 10_000 ? "true" : "false"}
              title="до закрытия свечи"
            >
              {форматТаймераСвечи(остатокСвечи)}
            </span>
            <div className="терминал-сторона" role="group" aria-label="сторона позиции">
              <button
                type="button"
                data-side="long"
                data-on={вход === "LONG"}
                onClick={() => {
                  входВыбран.current = true;
                  setВход("LONG");
                }}
              >
                Long
              </button>
              <button
                type="button"
                data-side="short"
                data-on={вход === "SHORT"}
                onClick={() => {
                  входВыбран.current = true;
                  setВход("SHORT");
                }}
              >
                Short
              </button>
            </div>
            <label className="терминал-поле" title="Маржа сделки в USDT. Позиция = маржа × плечо. Enter — применить и к стоящему входу.">
              USDT
              <input
                type="text"
                inputMode="decimal"
                value={объемВвод}
                onChange={(e) => {
                  const текст = e.target.value.replace(/[^\d.,]/g, "");
                  setОбъемВвод(текст);
                  const n = Number(текст.replace(",", "."));
                  // Новые ордера сразу берут введённое; стоящий вход правим по Enter/уходу из поля.
                  if (n > 0) {
                    объемRef.current = n;
                    setОбъем(n);
                  }
                }}
                onBlur={(e) => принятьОбъем(e.currentTarget.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") e.currentTarget.blur();
                }}
              />
            </label>
            <label className="терминал-поле" title="Плечо монеты на бирже. Enter — отправить на BingX.">
              x
              <input
                type="text"
                inputMode="numeric"
                value={плечоВвод}
                onChange={(e) => setПлечоВвод(e.target.value.replace(/\D/g, "").slice(0, 3))}
                onBlur={(e) => {
                  const n = Number(e.currentTarget.value);
                  if (n >= 1 && n <= 125) void сменитьПлечо(n);
                  else setПлечоВвод(String(плечо));
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") e.currentTarget.blur();
                }}
              />
            </label>
            <span className="терминал-номинал числа" title="Размер позиции: маржа × плечо">
              = {форматЧисла(объем * плечо)}$
            </span>
            <button
              type="button"
              className="терминал-кнопка"
              data-on={автовход ? "true" : "false"}
              title={
                автовход
                  ? `Digash автовход: ${(АВТО_ДОЛЯ_БАЛАНСА * 100).toFixed(0)}% баланса ×${АВТО_ПЛЕЧО}, макс ${АВТО_МАКС_ПОЗИЦИЙ} поз. ${автоСтатус || "ждём пробой"}`
                  : "Автовход выключен"
              }
              onClick={() => {
                const след = !загрузитьАвтовход();
                автовходВклRef.current = след;
                задатьАвтовход(след);
                setАвтовход(след);
                setАвтоСтатус(след ? "ждём вердикт" : "выкл");
              }}
            >
              {автовход ? "авто" : "ручн"}
            </button>
            <button className="терминал-кнопка" disabled={занято || ордера.length === 0} onClick={() => void отменитьВсе()}>
              Отмена
            </button>
            <button className="терминал-кнопка терминал-закрыть" aria-label="закрыть" onClick={onЗакрыть}>
              ✕
            </button>
          </div>
        </div>
        {картина?.показывать ? (
          <div
            className={`терминал-статус картина числа картина-${картина.тон}${картина.вниз ? " картина-вниз" : ""}${картина.входЕсть ? " картина-вход" : ""}`}
            title={
              картина.план
                ? `Digash · ${картина.план.вверх ? "LONG" : "SHORT"} ${картина.план.сценарий} ${картина.входPct}%\nSL за ${картина.план.якорьSl}: ${картина.план.sl}\nTP перед ${картина.план.якорьTp}: ${картина.план.tp}`
                : картина.текст
            }
          >
            {картина.текст}
            {автовход ? <span className="картина-авто"> · авто{автоСтатус ? ` · ${автоСтатус}` : ""}</span> : null}
          </div>
        ) : (
          // Строка мозга есть всегда — шапка не меняет высоту, график не прыгает.
          <div className="терминал-статус картина числа text-slate-500">
            мозг смотрит уровень…
            {автовход ? <span className="картина-авто"> · авто{автоСтатус ? ` · ${автоСтатус}` : ""}</span> : null}
          </div>
        )}
      </header>
      <div
        className="терминал-ошибка"
        data-тон={!ошибка ? "пусто" : ПЛОХОЙ_СТАТУС.test(ошибка) ? "ошибка" : "инфо"}
        role="status"
        aria-live="polite"
        title={ошибка || undefined}
      >
        {ошибка || (автовход ? "авто: вход по мозгу, TP/SL ставятся сами · вручную ЛКМ — вход, затем TP и SL" : "ЛКМ — вход, затем TP и SL · Shift — SL · Ctrl — TP")}
      </div>
      <div className="терминал-тело">
        <div ref={рабочаяRef} className="терминал-рабочая" data-раскладка={вид}>
          <div className="терминал-график">
            <div ref={холст} className="график-холст" role="application" aria-label="свечной график" />
            <ЛинейкаГрафика
              холст={холст}
              chartRef={chartRef}
              серияRef={свечиRef as unknown as RefObject<import("lightweight-charts").ISeriesApi<import("lightweight-charts").SeriesType> | null>}
              активна={линейка}
              секундБара={СЕКУНД_ТФ[таймфрейм] ?? 60}
              onГотово={() => setЛинейка(false)}
            />
            <РисованиеУровня
              символ={монета.символ}
              холст={холст}
              chartRef={chartRef}
              серияRef={свечиRef as unknown as RefObject<import("lightweight-charts").ISeriesApi<import("lightweight-charts").SeriesType> | null>}
              активна={рисунок}
              onГотово={() => setРисунок(false)}
              onНарисован={() => уровниПерерисовать.current?.()}
            />
            <div className="терминал-инструменты">
              <button
                type="button"
                className="терминал-инструмент"
                data-on={линейка ? "true" : "false"}
                title="Линейка: протяни по графику — % изменения, бары, время. Также Alt+перетаскивание. Esc — убрать."
                onClick={() => {
                  setРисунок(false);
                  setЛинейка((л) => !л);
                }}
              >
                📏
              </button>
              <button
                type="button"
                className="терминал-инструмент"
                data-on={рисунок ? "true" : "false"}
                title="Уровень: протяни от первой вершины ко второй. Линия дойдёт до текущей свечи. Esc — стереть ручной уровень."
                onClick={() => {
                  setЛинейка(false);
                  setРисунок((р) => !р);
                }}
              >
                ∕
              </button>
              {сенсор ? (
                <button
                  type="button"
                  className="терминал-инструмент"
                  data-on={стаканСкрыт ? "false" : "true"}
                  title={стаканСкрыт ? "Показать стакан справа" : "Скрыть стакан — весь экран под график"}
                  onClick={переключитьСтаканМоб}
                >
                  {стаканСкрыт ? "стакан ◂" : "стакан ▸"}
                </button>
              ) : (
                <select
                  className="терминал-инструмент"
                  value={раскладка}
                  title="Где показывать стакан"
                  onChange={(e) => setРаскладка(e.target.value as РаскладкаСтакана)}
                >
                  {РАСКЛАДКИ.map((р) => (
                    <option key={р.значение} value={р.значение}>
                      {р.подпись}
                    </option>
                  ))}
                </select>
              )}
            </div>
          </div>
          {вид !== "скрыт" ? (
            <>
              <div
                className="терминал-край"
                role="separator"
                aria-label="потяни, чтобы изменить размер стакана"
                title="Потяни, чтобы изменить размер стакана"
                onPointerDown={тянутьКрай}
              />
              <СтаканТерминала
                символ={монета.символ}
                раскладка={вид}
                шкалаRef={шкалаСтакана}
                курсорRef={курсорСтакана}
                кадрRef={кадрСтакана}
                линииRef={линииСтакана}
                onЦена={ценаСоСтакана}
                onКурсор={курсорСоСтакана}
                размер={вид === "справа" || вид === "слева" ? размерСтакана.бок : размерСтакана.низ}
              />
            </>
          ) : null}
        </div>
        <aside className="терминал-боковая">
          {чужой ? (
            <div className="терминал-карточка text-xs text-slate-500">Эту монету ведёт Откат. Скальпер её позицию и ордера не трогает.</div>
          ) : позиции.length === 0 ? (
            <div className="терминал-карточка терминал-подсказка text-xs text-slate-500">
              Авто: {(АВТО_ДОЛЯ_БАЛАНСА * 100).toFixed(0)}% баланса × плечо {АВТО_ПЛЕЧО} по вердикту мозга (кнопка «авто»). Вручную: маржа USDT × плечо, ЛКМ лимитка → tp → sl.
            </div>
          ) : (
            позиции.map((п) => {
              const этаЛонг = п.колво > 0 && !/SHORT/i.test(п.сторона);
              const этотPnl = pnlПозиции(п, монета.цена);
              const этаМаржа = маржа(п);
              const этотPct = этаМаржа > 0 ? (этотPnl / этаМаржа) * 100 : 0;
              return (
                <div key={`${п.символ}-${п.сторона}`} className="терминал-карточка">
                  <div className="терминал-ордер" style={{ borderTop: 0, paddingTop: 0 }}>
                    <div>
                      <div className="text-[10px] uppercase tracking-wider text-slate-500">Позиция</div>
                      <div className={`text-sm font-semibold ${этаЛонг ? "text-emerald-400" : "text-rose-400"}`}>
                        {этаЛонг ? "Long" : "Short"} {п.плечо || плечо}x
                      </div>
                    </div>
                    <button className="терминал-х" aria-label="закрыть позицию" title="Закрыть позицию" onClick={() => void закрытьПозицию(п)}>
                      ✕
                    </button>
                  </div>
                  <div className="числа mt-1 text-xs text-slate-300">Кол-во {Math.abs(п.колво)}</div>
                  <div className="числа text-xs text-slate-300">Средняя {форматЦены(п.средняя)}</div>
                  <div className={`числа text-sm font-semibold ${этотPnl >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                    PnL {форматPnl(этотPnl)} USDT
                  </div>
                  <div className={`числа text-xs ${этотPct >= 0 ? "text-emerald-400" : "text-rose-400"}`}>{форматPnl(этотPct)}%</div>
                  {п.ликвидация > 0 ? <div className="числа text-xs text-rose-300">Ликв. {форматЦены(п.ликвидация)}</div> : null}
                </div>
              );
            })
          )}
          <div className="терминал-карточка">
            <div className="mb-1 text-[10px] uppercase tracking-wider text-slate-500">Ордера</div>
            {ордера.length === 0 && !(планTp > 0) && !(планSl > 0) ? <div className="text-xs text-slate-500">нет открытых</div> : null}
            {сПравками(ордера, ждёмЦену.current).map((о) => {
              const роль = рольОрдера(о, позиция?.сторона);
              const цена = ценаОрдера(о);
              const имяРоли = роль === "tp" ? "TP" : роль === "sl" ? "SL" : роль === "стоп" ? (о.сторона === "BUY" ? "Stop Buy" : "Stop Sell") : о.сторона === "BUY" ? "Buy" : "Sell";
              return (
                <div key={о.id} className="терминал-ордер">
                  <div>
                    <div className="text-xs font-medium text-slate-200">{имяРоли}</div>
                    <div className="числа text-[11px] text-slate-400">
                      {форматЦены(цена)}
                      {о.колво > 0 ? ` · ${о.колво}${цена > 0 ? ` ≈ ${форматЧисла(о.колво * цена)}$` : ""}` : ""}
                    </div>
                  </div>
                  <button className="терминал-х" onClick={() => void отменить(о.id)} aria-label="отменить ордер">
                    ✕
                  </button>
                </div>
              );
            })}
            {планTp > 0 && !ордера.some((о) => рольОрдера(о, позиция?.сторона) === "tp") ? (
              <div className="терминал-ордер">
                <div>
                  <div className="text-xs font-medium text-emerald-300/90">TP план</div>
                  <div className="числа text-[11px] text-slate-400">{форматЦены(планTp)}</div>
                </div>
                <button className="терминал-х" onClick={() => сохранитьПлан(0, планSl)} aria-label="убрать TP план">
                  ✕
                </button>
              </div>
            ) : null}
            {планSl > 0 && !ордера.some((о) => рольОрдера(о, позиция?.сторона) === "sl") ? (
              <div className="терминал-ордер">
                <div>
                  <div className="text-xs font-medium text-rose-300/90">SL план</div>
                  <div className="числа text-[11px] text-slate-400">{форматЦены(планSl)}</div>
                </div>
                <button className="терминал-х" onClick={() => сохранитьПлан(планTp, 0)} aria-label="убрать SL план">
                  ✕
                </button>
              </div>
            ) : null}
          </div>
        </aside>
      </div>
    </div>
  );
}
