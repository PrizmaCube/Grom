"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Терминал, type СобытиеСчёта, type ОрдерТерминала, type ПозицияТерминала, однаЗащита, рольОрдера, ценаОрдера, писатьПлан } from "./terminal";
import { защитаДляПозиции, type КартинаПробоя } from "./картина";
import { записатьСделку, скоростьЛенты } from "./лента";
import { опубликоватьРынок } from "./шина-рынка";
import { НАКЛОНОВ_НА_ГРАФИКЕ, ОКНО_МОЗГА, думать, мозгВедёт, подключитьМозг, подписатьсяНаМозг } from "./мозг";
import { выбратьРабочийУровень, ценаРабочегоУровня } from "./рабочий-уровень";
import { среднийХод } from "./уровни";
import {
  выполнитьАвтовход,
  закрытьПросроченныйСкальп,
  сброситьСкальп,
  дописатьЗащиту,
  сброситьЗащиту,
  снятьЛишниеЗащиты,
  загрузитьАвтовход,
  задатьАвтовход,
  подписатьсяНаАвтовход,
  автовходВключён,
  синхСлотовАвтовхода,
  следитьЗаЛимиткой,
  следитьЗаРучнымиЛимитками,
  символыАвтоЛимиток,
  АВТО_МАКС_ПОЗИЦИЙ,
  АВТО_ПЛЕЧО,
  АВТО_ДОЛЯ_БАЛАНСА,
} from "./автовход";
import { безСнятых, ордерСнят, наСнятие } from "./ордера-учёт";
import { войтиГоризонтально, выйтиИзГоризонта } from "./полный-экран";
import { Бектест } from "./бектест";

const НЕТ_ОРДЕРОВ: ОрдерТерминала[] = [];
const НЕТ_ПОЗИЦИЙ: ПозицияТерминала[] = [];
import { закрывающийИзСырого, защитаИзСырого } from "@/библиотека/защита";
import { круглаяЦена } from "@/библиотека/круглые";
import { плотностиИзГлубины, плотностиУЛинии, ПЛОТНОСТЕЙ_НА_ГРАФИКЕ, type ПлотностьСтакана } from "@/библиотека/стакан";

type Режим = "demo" | "live";
type Таймфрейм = "1m" | "5m" | "15m";
type СерияСвечей = import("lightweight-charts").ISeriesApi<"Candlestick">;
type СерияОбъёма = import("lightweight-charts").ISeriesApi<"Histogram">;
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

type Монета = {
  символ: string;
  цена: number;
  изменение24ч: number;
  оборотUsdt: number;
  волатильность: number;
  сделки24ч: number;
  корреляцияBtc: number;
  иконка?: string;
};

type КаталогПункт = {
  символ: string;
  цена: number;
  изменение24ч: number;
  оборотUsdt: number;
};

const КЛЮЧ_ИЗБРАННЫХ = "избранные-монеты";
const КЛЮЧ_ПОЛНОГО = "терминал-полный";
const СИМВОЛ_МОНЕТЫ = /^[A-Z0-9]{2,15}-USDT$/;

function читатьПолный(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const изUrl = (new URLSearchParams(window.location.search).get("монета") ?? "").toUpperCase();
    if (СИМВОЛ_МОНЕТЫ.test(изUrl)) return изUrl;
    const изПамяти = (window.localStorage.getItem(КЛЮЧ_ПОЛНОГО) ?? "").toUpperCase();
    if (СИМВОЛ_МОНЕТЫ.test(изПамяти)) return изПамяти;
  } catch {
    /* ignore */
  }
  return null;
}

function писатьПолный(символ: string | null) {
  if (typeof window === "undefined") return;
  try {
    if (символ) window.localStorage.setItem(КЛЮЧ_ПОЛНОГО, символ);
    else window.localStorage.removeItem(КЛЮЧ_ПОЛНОГО);
    const url = new URL(window.location.href);
    if (символ) url.searchParams.set("монета", символ);
    else url.searchParams.delete("монета");
    const след = `${url.pathname}${url.search}${url.hash}`;
    if (`${window.location.pathname}${window.location.search}${window.location.hash}` !== след) {
      window.history.replaceState(window.history.state, "", след);
    }
  } catch {
    /* ignore */
  }
}

function читатьИзбранные(): string[] {
  try {
    const сырой = window.localStorage.getItem(КЛЮЧ_ИЗБРАННЫХ);
    if (!сырой) return [];
    const з = JSON.parse(сырой) as unknown;
    if (!Array.isArray(з)) return [];
    return [...new Set(з.map((с) => String(с).toUpperCase()).filter((с) => /^[A-Z0-9]{2,15}-USDT$/.test(с)))].slice(0, 40);
  } catch {
    return [];
  }
}

function писатьИзбранные(список: string[]) {
  window.localStorage.setItem(КЛЮЧ_ИЗБРАННЫХ, JSON.stringify(список.slice(0, 40)));
}

function монетаИзКаталога(п: КаталогПункт): Монета {
  return {
    символ: п.символ,
    цена: п.цена,
    изменение24ч: п.изменение24ч,
    оборотUsdt: п.оборотUsdt,
    волатильность: 0,
    сделки24ч: 0,
    корреляцияBtc: 0,
  };
}

const ТАЙМФРЕЙМЫ: Таймфрейм[] = ["1m", "5m", "15m"];
const СМЕЩЕНИЕ_ЕКБ = 5 * 60 * 60 * 1000;
const ШАГ_МС: Record<Таймфрейм, number> = { "1m": 60_000, "5m": 300_000, "15m": 900_000 };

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

function форматЧисла(значение: number): string {
  if (!Number.isFinite(значение)) return "—";
  const абс = Math.abs(значение);
  if (абс >= 1_000_000_000) return `${(значение / 1_000_000_000).toFixed(2)}B`;
  if (абс >= 1_000_000) return `${(значение / 1_000_000).toFixed(2)}M`;
  if (абс >= 1_000) return `${(значение / 1_000).toFixed(2)}K`;
  return значение.toFixed(абс >= 100 ? 0 : 2);
}

function форматЦены(значение: number): string {
  if (!Number.isFinite(значение) || значение === 0) return "—";
  if (значение >= 1000) return значение.toFixed(2);
  if (значение >= 1) return значение.toFixed(4);
  return значение.toFixed(6);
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

type БарУровня = { time: UTC; open: number; high: number; low: number; close: number };

function какМс(время: number): number {
  if (!Number.isFinite(время) || время <= 0) return Date.now();
  return время < 10_000_000_000 ? время * 1000 : время;
}

function открытиеСвечи(мс: number, тф: Таймфрейм): number {
  const шаг = ШАГ_МС[тф];
  return Math.floor(какМс(мс) / шаг) * шаг;
}

const ОТСТУП_СПРАВА = 14;

type ВидГрафика = { spacing: number; позиция: number };

function ключВида(символ: string, тф: string) {
  return `вид-графика:${символ}:${тф}`;
}

function читатьВид(символ: string, тф: string): ВидГрафика | null {
  try {
    const сырой = window.localStorage.getItem(ключВида(символ, тф));
    if (!сырой) return null;
    const з = JSON.parse(сырой) as ВидГрафика;
    if (!Number.isFinite(з.spacing) || !Number.isFinite(з.позиция)) return null;
    return з;
  } catch {
    return null;
  }
}

function писатьВид(символ: string, тф: string, вид: ВидГрафика) {
  window.localStorage.setItem(ключВида(символ, тф), JSON.stringify(вид));
}

function какОбъект(значение: unknown): Record<string, unknown> {
  if (Array.isArray(значение)) return (значение[0] as Record<string, unknown>) ?? {};
  if (значение && typeof значение === "object") return значение as Record<string, unknown>;
  return {};
}

function числоСчёта(значение: unknown, запас = 0): number {
  const n = Number(значение);
  return Number.isFinite(n) ? n : запас;
}

function ордерИзWs(сырой: Record<string, unknown>): ОрдерТерминала | null {
  const id = String(сырой.orderID ?? сырой.orderId ?? сырой.i ?? "");
  const символ = String(сырой.symbol ?? сырой.s ?? "");
  if (!id || !символ) return null;
  return {
    id,
    символ,
    сторона: String(сырой.side ?? сырой.S ?? "BUY").toUpperCase() === "SELL" ? "SELL" : "BUY",
    позиция: String(сырой.positionSide ?? сырой.ps ?? "BOTH"),
    тип: String(сырой.type ?? сырой.o ?? "LIMIT"),
    цена: числоСчёта(сырой.price ?? сырой.p),
    стоп: числоСчёта(сырой.stopPrice ?? сырой.sp),
    ...защитаИзСырого(сырой),
    колво: числоСчёта(сырой.origQty ?? сырой.q ?? сырой.quantity),
    статус: String(сырой.status ?? сырой.X ?? сырой.x ?? "NEW"),
    ...(закрывающийИзСырого(сырой) ? { закрытие: true } : {}),
  };
}

/** Быстрая сделка из WS FILL — чтобы PnL/история не ждали REST. */
function сделкаИзWsОрдера(сырой: Record<string, unknown>, вход?: { цена: number; колво: number }): СделкаИстории | null {
  const статус = String(сырой.status ?? сырой.X ?? сырой.x ?? "").toUpperCase();
  if (!/FILL/.test(статус)) return null;
  const символ = String(сырой.symbol ?? сырой.s ?? "");
  if (!символ) return null;
  const цена = числоСчёта(сырой.avgPrice ?? сырой.ap ?? сырой.price ?? сырой.p);
  const колво =
    числоСчёта(сырой.executedQty ?? сырой.z ?? сырой.filledQty) ||
    числоСчёта(сырой.origQty ?? сырой.q ?? сырой.quantity);
  const pnl = числоСчёта(сырой.realizedPnl ?? сырой.realisedPnl ?? сырой.rp ?? сырой.realizedProfit);
  const комиссия = числоСчёта(сырой.commission ?? сырой.n ?? сырой.fee);
  const время = числоСчёта(сырой.time ?? сырой.T ?? сырой.updateTime ?? сырой.E) || Date.now();
  const времяМс = время < 10_000_000_000 ? время * 1000 : время;
  const id = String(сырой.orderID ?? сырой.orderId ?? сырой.i ?? `${символ}-${времяМс}`);
  const сторона = String(сырой.positionSide ?? сырой.ps ?? сырой.side ?? сырой.S ?? "");
  // Только закрытия с PnL или полный круг, если знаем вход.
  if (!(Math.abs(pnl) > 0) && !(вход && вход.цена > 0 && цена > 0)) return null;
  return {
    id: `ws:${id}`,
    время: времяМс,
    символ,
    сторона,
    колво: Math.abs(колво || вход?.колво || 0),
    вход: вход?.цена && вход.цена > 0 ? вход.цена : 0,
    выход: цена,
    pnl,
    комиссия,
  };
}

function влитьСделку(список: СделкаИстории[], сделка: СделкаИстории): СделкаИстории[] {
  const без = список.filter((с) => с.id !== сделка.id && !(с.символ === сделка.символ && Math.abs(с.время - сделка.время) < 3000 && Math.abs(с.pnl - сделка.pnl) < 1e-6));
  return [сделка, ...без].sort((а, б) => б.время - а.время).slice(0, 50);
}

function позицияИзWs(сырой: Record<string, unknown>): ПозицияТерминала | null {
  const символ = String(сырой.symbol ?? сырой.s ?? "");
  if (!символ) return null;
  const колво =
    числоСчёта(сырой.positionAmt) ||
    числоСчёта(сырой.pa) ||
    числоСчёта(сырой.availableAmt) ||
    числоСчёта(сырой.availableVolume);
  return {
    символ,
    сторона: String(сырой.positionSide ?? сырой.ps ?? (колво < 0 ? "SHORT" : "LONG")),
    колво,
    средняя: числоСчёта(сырой.avgPrice ?? сырой.ep ?? сырой.entryPrice),
    pnl: числоСчёта(сырой.unrealizedProfit ?? сырой.up),
    плечо: числоСчёта(сырой.leverage, 0),
    ликвидация: числоСчёта(сырой.liquidationPrice),
    ...защитаИзСырого(сырой),
  };
}

function живойОрдерКлиент(статус: string): boolean {
  const с = статус.toUpperCase();
  return с === "" || с === "NEW" || с === "PENDING" || с === "PARTIALLY_FILLED" || с === "LIVE" || с === "UNTRIGGERED" || с === "NOT_TRIGGERED";
}

type ЛинияЦены = { applyOptions: (опции: Record<string, unknown>) => void };
type СерияЛиний = {
  createPriceLine: (опции: Record<string, unknown>) => ЛинияЦены;
  removePriceLine: (линия: ЛинияЦены) => void;
};

function лонгПозиции(п: ПозицияТерминала): boolean {
  return п.колво > 0 && !/SHORT/i.test(п.сторона);
}

function pnlПозиции(п: ПозицияТерминала, цена: number): number {
  if (п.колво && п.средняя && цена && Math.abs(цена - п.средняя) > Math.max(п.средняя, 1) * 1e-8) {
    return лонгПозиции(п) ? (цена - п.средняя) * Math.abs(п.колво) : (п.средняя - цена) * Math.abs(п.колво);
  }
  return п.pnl;
}

function форматPnl(значение: number): string {
  const знак = значение > 0 ? "+" : "";
  return `${знак}${значение.toFixed(2)}`;
}

function чистыйPnl(сделка: { pnl: number; комиссия: number }): number {
  const комиссия = Number.isFinite(сделка.комиссия) ? сделка.комиссия : 0;
  return сделка.pnl + комиссия;
}

function ключПозиции(п: ПозицияТерминала): string {
  return `${п.символ}:${п.сторона}`;
}

type СделкаИстории = {
  id: string;
  время: number;
  символ: string;
  сторона: string;
  колво: number;
  вход: number;
  выход: number;
  pnl: number;
  комиссия: number;
};

function форматВремениЕкб(мс: number): string {
  if (!мс) return "—";
  const дата = new Date(мс + СМЕЩЕНИЕ_ЕКБ);
  const п = (n: number) => String(n).padStart(2, "0");
  return `${п(дата.getUTCHours())}:${п(дата.getUTCMinutes())} ${п(дата.getUTCDate())}.${п(дата.getUTCMonth() + 1)}`;
}

function сторонаСделки(сторона: string): string {
  if (/SHORT/i.test(сторона)) return "Short";
  if (/LONG/i.test(сторона)) return "Long";
  if (/SELL/i.test(сторона)) return "Sell";
  if (/BUY/i.test(сторона)) return "Buy";
  return "—";
}

function История({ сделки, грузим, ошибка }: { сделки: СделкаИстории[]; грузим: boolean; ошибка: string }) {
  const [открыта, setОткрыта] = useState(false);
  let побед = 0;
  let поражений = 0;
  for (const сделка of сделки) {
    const pnl = чистыйPnl(сделка);
    if (pnl > 0) побед += 1;
    else if (pnl < 0) поражений += 1;
  }
  const решающих = побед + поражений;
  const винрейт = решающих ? (побед / решающих) * 100 : 0;

  return (
    <div className="история-меню">
      <button className={`история-кнопка ${открыта ? "история-кнопка-он" : ""}`} aria-expanded={открыта} onClick={() => setОткрыта((в) => !в)}>
        История{решающих ? ` ${винрейт.toFixed(0)}%` : ""} <span className="история-шеврон">{открыта ? "▴" : "▾"}</span>
      </button>
      {открыта ? (
        <div className="история-панель" role="dialog" aria-label="история сделок">
          <div className="история-шапка">
            <span>
              Сделки · 7 дней
              {решающих ? ` · винрейт ${винрейт.toFixed(1)}% · ${побед} из ${решающих}` : ""}
            </span>
            <button className="история-свернуть" onClick={() => setОткрыта(false)}>
              свернуть
            </button>
          </div>
          {грузим && !сделки.length ? <div className="история-пусто">загрузка…</div> : null}
          {ошибка ? <div className="история-ошибка">{ошибка}</div> : null}
          {!грузим && !сделки.length && !ошибка ? <div className="история-пусто">нет сделок за неделю</div> : null}
          {сделки.length ? (
            <>
              <div className="история-колонки">
                <span>Время</span>
                <span>Монета</span>
                <span>Сторона</span>
                <span>Кол-во</span>
                <span>Цена</span>
                <span>PnL</span>
              </div>
              <div className="история-список">
                {сделки.map((с) => {
                  const лонг = /LONG|BUY/i.test(с.сторона) && !/SHORT/i.test(с.сторона);
                  return (
                    <div key={с.id} className="история-ряд">
                      <span className="числа история-время">{форматВремениЕкб(с.время)}</span>
                      <span className="история-монета">{с.символ.replace("-USDT", "")}</span>
                      <span className={лонг ? "text-emerald-400" : "text-rose-400"}>{сторонаСделки(с.сторона)}</span>
                      <span className="числа">{с.колво ? с.колво : "—"}</span>
                      <span className="числа">
                        {с.вход && с.выход && Math.abs(с.вход - с.выход) > 0
                          ? `${форматЦены(с.вход)}→${форматЦены(с.выход)}`
                          : форматЦены(с.выход || с.вход)}
                      </span>
                      <span className={`числа ${чистыйPnl(с) >= 0 ? "text-emerald-400" : "text-rose-400"}`} title="движение цены и комиссия">
                        {форматPnl(чистыйPnl(с))}
                      </span>
                    </div>
                  );
                })}
              </div>
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

type ИтогСчёта = {
  реализовано: number;
  комиссии: number;
  фандинг: number;
  итого: number;
  сделок: number;
  с: number;
  /** Только у demo-кошелька. */
  старт?: number;
  побед?: number;
  поражений?: number;
  лучшая?: number;
  худшая?: number;
  просадка?: number;
};

/** Свой demo-кошелёк поверх реального рынка: баланс задаётся здесь, статистика — своя. */
function ДемоКошелёк({ кошелёк, итог, onИзменён }: { кошелёк: number; итог: ИтогСчёта | null; onИзменён: () => void }) {
  const [открыт, setОткрыт] = useState(false);
  const [сумма, setСумма] = useState("100");
  const [занято, setЗанято] = useState(false);
  const [сообщение, setСообщение] = useState("");

  const применить = async (сброс: boolean) => {
    const баланс = Number(сумма.replace(",", "."));
    if (!(баланс > 0)) {
      setСообщение("введите сумму больше 0");
      return;
    }
    if (сброс && !window.confirm(`Сбросить demo-счёт? Ордера снимутся, позиции закроются без PnL, статистика очистится. Новый баланс: ${баланс} USDT.`)) return;
    setЗанято(true);
    try {
      const ответ = await fetch("/api/balans?режим=demo", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ баланс, сброс }),
      });
      const json = await ответ.json();
      if (json.ошибка) throw new Error(String(json.ошибка));
      setСообщение(сброс ? `счёт сброшен · ${баланс} USDT` : `баланс ${баланс} USDT`);
      onИзменён();
    } catch (ошибка) {
      setСообщение(ошибка instanceof Error ? ошибка.message : "баланс не изменён");
    } finally {
      setЗанято(false);
    }
  };

  const сделок = итог?.сделок ?? 0;
  const винрейт = сделок ? ((итог?.побед ?? 0) / сделок) * 100 : 0;
  const ряды: [string, string, number?][] = [
    ["Кошелёк", `${форматЧисла(кошелёк)} USDT`],
    ["Старт", итог?.старт ? `${форматЧисла(итог.старт)} USDT` : "—"],
    ["PnL", итог ? форматPnl(итог.итого) : "—", итог?.итого],
    ["Комиссии", итог ? форматPnl(итог.комиссии) : "—"],
    ["Сделок", сделок ? `${сделок} · ${итог?.побед ?? 0} в плюс / ${итог?.поражений ?? 0} в минус` : "0"],
    ["Винрейт", сделок ? `${винрейт.toFixed(1)}%` : "—"],
    ["Лучшая / худшая", сделок ? `${форматPnl(итог?.лучшая ?? 0)} / ${форматPnl(итог?.худшая ?? 0)}` : "—"],
    ["Макс. просадка", сделок ? `${форматPnl(-(итог?.просадка ?? 0))}` : "—"],
  ];

  return (
    <div className="история-меню">
      <button
        className={`история-кнопка ${открыт ? "история-кнопка-он" : ""}`}
        aria-expanded={открыт}
        onClick={() => setОткрыт((в) => !в)}
        title="demo-кошелёк: реальный рынок, исполнение и статистика — свои"
      >
        Demo-кошелёк <span className="история-шеврон">{открыт ? "▴" : "▾"}</span>
      </button>
      {открыт ? (
        <div className="история-панель демо-панель" role="dialog" aria-label="demo-кошелёк">
          <div className="история-шапка">
            <span>Demo-кошелёк · реальный рынок</span>
            <button className="история-свернуть" onClick={() => setОткрыт(false)}>
              свернуть
            </button>
          </div>
          <div className="демо-статы числа">
            {ряды.map(([имя, значение, знак]) => (
              <div key={имя} className="демо-ряд">
                <span>{имя}</span>
                <b className={знак == null ? "" : знак > 0 ? "text-emerald-400" : знак < 0 ? "text-rose-400" : ""}>{значение}</b>
              </div>
            ))}
          </div>
          <div className="демо-баланс">
            <input
              value={сумма}
              inputMode="decimal"
              onChange={(e) => setСумма(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void применить(false);
              }}
              aria-label="баланс demo-кошелька, USDT"
            />
            <button type="button" disabled={занято} onClick={() => void применить(false)} title="кошелёк станет этой суммой, сделки и статистика остаются">
              Установить
            </button>
            <button type="button" className="демо-сброс" disabled={занято} onClick={() => void применить(true)} title="счёт с нуля: ордера, позиции и статистика очищаются">
              Сбросить всё
            </button>
          </div>
          {сообщение ? <div className="история-пусто">{сообщение}</div> : null}
        </div>
      ) : null}
    </div>
  );
}

function ИзбранныеПанель({
  избранные,
  каталог,
  рынок,
  onПереключить,
  onОткрыть,
}: {
  избранные: string[];
  каталог: КаталогПункт[];
  рынок: Монета[];
  onПереключить: (символ: string) => void;
  onОткрыть: (символ: string) => void;
}) {
  const [открыта, setОткрыта] = useState(false);
  const [поиск, setПоиск] = useState("");
  const запрос = поиск.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");

  const картаРынка = new Map(рынок.map((м) => [м.символ, м]));
  const картаКаталога = new Map(каталог.map((м) => [м.символ, м]));

  const найти = (символ: string): КаталогПункт | null => {
    const изРынка = картаРынка.get(символ);
    if (изРынка) {
      return { символ, цена: изРынка.цена, изменение24ч: изРынка.изменение24ч, оборотUsdt: изРынка.оборотUsdt };
    }
    return картаКаталога.get(символ) ?? null;
  };

  const свои = избранные.map((с) => найти(с) ?? { символ: с, цена: 0, изменение24ч: 0, оборотUsdt: 0 });
  const поискСписок =
    запрос.length >= 1
      ? каталог
          .filter((м) => м.символ.includes(запрос) || м.символ.replace("-USDT", "").includes(запрос))
          .slice(0, 12)
      : [];

  return (
    <div className="история-меню">
      <button
        className={`история-кнопка ${открыта ? "история-кнопка-он" : ""}`}
        aria-expanded={открыта}
        onClick={() => setОткрыта((в) => !в)}
        title="избранные монеты"
      >
        ★ Избранные{избранные.length ? ` ${избранные.length}` : ""} <span className="история-шеврон">{открыта ? "▴" : "▾"}</span>
      </button>
      {открыта ? (
        <div className="избранные-панель" role="dialog" aria-label="избранные монеты">
          <div className="история-шапка">
            <span>Избранные</span>
            <button className="история-свернуть" onClick={() => setОткрыта(false)}>
              свернуть
            </button>
          </div>
          <div className="избранные-поиск">
            <input
              value={поиск}
              onChange={(e) => setПоиск(e.target.value)}
              placeholder="найти монету · SOL, PEPE…"
              autoFocus
            />
          </div>
          {поискСписок.length ? (
            <div className="избранные-блок">
              <div className="избранные-метка">поиск</div>
              {поискСписок.map((м) => {
                const вИзбранном = избранные.includes(м.символ);
                return (
                  <div key={`п-${м.символ}`} className="избранные-ряд">
                    <button type="button" className="избранные-имя" onClick={() => { onОткрыть(м.символ); setОткрыта(false); }}>
                      <span>{м.символ.replace("-USDT", "")}</span>
                      <span className={`числа ${м.изменение24ч >= 0 ? "text-emerald-400" : "text-rose-400"}`}>{форматЦены(м.цена)}</span>
                    </button>
                    <button
                      type="button"
                      className={`избранные-звезда ${вИзбранном ? "избранные-звезда-он" : ""}`}
                      aria-label={вИзбранном ? "убрать" : "в избранное"}
                      onClick={() => onПереключить(м.символ)}
                    >
                      ★
                    </button>
                  </div>
                );
              })}
            </div>
          ) : null}
          <div className="избранные-блок">
            <div className="избранные-метка">ваши</div>
            {!свои.length ? <div className="история-пусто">добавьте монету ★ на карточке или через поиск</div> : null}
            {свои.map((м) => (
              <div key={м.символ} className="избранные-ряд">
                <button type="button" className="избранные-имя" onClick={() => { onОткрыть(м.символ); setОткрыта(false); }}>
                  <span>{м.символ.replace("-USDT", "")}</span>
                  <span className="числа">{м.цена > 0 ? форматЦены(м.цена) : "—"}</span>
                </button>
                <button type="button" className="избранные-звезда избранные-звезда-он" aria-label="убрать" onClick={() => onПереключить(м.символ)}>
                  ★
                </button>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}

function собратьСетку(топ: Монета[], позиции: ПозицияТерминала[], живой: Монета[], ордера: ОрдерТерминала[] = []): Монета[] {
  const поСимволу = new Map<string, Монета>();
  for (const м of живой) поСимволу.set(м.символ, м);
  for (const м of топ) {
    const был = поСимволу.get(м.символ);
    поСимволу.set(м.символ, был ? { ...м, цена: был.цена || м.цена } : м);
  }
  for (const п of позиции) {
    if (поСимволу.has(п.символ)) continue;
    поСимволу.set(п.символ, {
      символ: п.символ,
      цена: п.средняя,
      изменение24ч: 0,
      оборотUsdt: 0,
      волатильность: 0,
      сделки24ч: 0,
      корреляцияBtc: 0,
    });
  }
  const символыПозиций: string[] = [];
  for (const п of позиции) {
    if (!символыПозиций.includes(п.символ)) символыПозиций.push(п.символ);
  }
  const символыВхода: string[] = [];
  for (const о of ордера) {
    if (символыПозиций.includes(о.символ) || символыВхода.includes(о.символ)) continue;
    const роль = рольОрдера(о);
    if (роль !== "лимит" && роль !== "стоп") continue;
    символыВхода.push(о.символ);
    if (!поСимволу.has(о.символ)) {
      поСимволу.set(о.символ, {
        символ: о.символ,
        цена: ценаОрдера(о) || 0,
        изменение24ч: 0,
        оборотUsdt: 0,
        волатильность: 0,
        сделки24ч: 0,
        корреляцияBtc: 0,
      });
    }
  }
  const занятые = new Set([...символыПозиций, ...символыВхода]);
  const первые = символыПозиций.map((с) => поСимволу.get(с)).filter((м): м is Монета => Boolean(м));
  const входы = символыВхода.map((с) => поСимволу.get(с)).filter((м): м is Монета => Boolean(м));
  const остальные = [...поСимволу.values()].filter((м) => !занятые.has(м.символ));
  return [...первые, ...входы, ...остальные].slice(0, 9);
}

function ключСчёта(режим: Режим) {
  return `счёт-биржи:${режим}`;
}

function событиеСчётаИзПакета(пакет: Record<string, unknown>, n: number): СобытиеСчёта | null {
  const внутренний = какОбъект(пакет.data);
  const e = String(пакет.e ?? внутренний.e ?? "");
  if (e !== "ORDER_TRADE_UPDATE" && e !== "ACCOUNT_UPDATE" && e !== "ORDER_UPDATE") return null;
  const сыройОрдер = какОбъект(пакет.o ?? внутренний.o ?? пакет.order ?? внутренний.order);
  const ордер = ордерИзWs(сыройОрдер);
  const a = какОбъект(пакет.a ?? внутренний.a);
  const списокП = (Array.isArray(a.P) ? a.P : Array.isArray(a.p) ? a.p : []) as Record<string, unknown>[];
  const позиции = списокП.map(позицияИзWs).filter((п): п is ПозицияТерминала => Boolean(п));
  return { n, e: e === "ORDER_UPDATE" ? "ORDER_TRADE_UPDATE" : e, ордер: ордер ?? undefined, позиции };
}

function цветЗначка(имя: string): string {
  let х = 2166136261;
  for (let i = 0; i < имя.length; i += 1) {
    х ^= имя.charCodeAt(i);
    х = Math.imul(х, 16777619);
  }
  return `hsl(${(х >>> 0) % 360} 62% 44%)`;
}

function Значок({ база }: { база: string }) {
  return (
    <span
      className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[9px] font-semibold tracking-wide text-white"
      style={{ background: цветЗначка(база) }}
    >
      {база.slice(0, 2)}
    </span>
  );
}

function Иконка({ база, url }: { база: string; url?: string }) {
  const [src, setSrc] = useState(url ?? "");
  useEffect(() => {
    setSrc(url ?? "");
  }, [url, база]);
  if (!src) return <Значок база={база} />;
  return (
    <img
      src={src}
      alt=""
      width={24}
      height={24}
      className="h-6 w-6 shrink-0 rounded-full bg-slate-800 object-cover"
      onError={() => setSrc("")}
    />
  );
}

function Карточка({
  монета,
  режим,
  таймфрейм,
  позиция,
  ордера = [],
  плотности = [],
  избранная = false,
  доступноUsdt = 0,
  открытыхПозиций = 0,
  чужой = false,
  onТаймфрейм,
  onСерия,
  onПолный,
  onИзбранное,
}: {
  монета: Монета;
  режим: Режим;
  таймфрейм: Таймфрейм;
  позиция?: ПозицияТерминала | null;
  ордера?: ОрдерТерминала[];
  плотности?: ПлотностьСтакана[];
  избранная?: boolean;
  доступноUsdt?: number;
  открытыхПозиций?: number;
  /** Монету ведёт Откат: скальпер её не торгует и не показывает её позицию. */
  чужой?: boolean;
  onТаймфрейм: (тф: Таймфрейм) => void;
  onСерия: (символ: string, свечи: СерияСвечей | null, объём: СерияОбъёма | null, бар: ЖивойБар | null, ключ?: string) => void;
  onПолный: () => void;
  onИзбранное: () => void;
}) {
  const холст = useRef<HTMLDivElement>(null);
  const chartRef = useRef<import("lightweight-charts").IChartApi | null>(null);
  const свечиКарточкиRef = useRef<СерияЛиний | null>(null);
  const линииКарточкиRef = useRef(new Map<string, ЛинияЦены>());
  const позицияRef = useRef(позиция ?? null);
  const ордераКарточкиRef = useRef(ордера);
  const плотностиКарточкиRef = useRef(плотности);
  const нарисоватьПлотностиRef = useRef<((п?: { цена: number; объёмUsdt: number }[]) => void) | null>(null);
  const ценаКартины = useRef(монета.цена);
  const [картина, setКартина] = useState<КартинаПробоя | null>(null);
  const [база12, setБаза12] = useState<number | null>(null);
  const [автоМетка, setАвтоМетка] = useState("");
  const [лентаСкор, setЛентаСкор] = useState({ скорость: 0, быстро: false, есть: false });
  const принятьКартину = useCallback((итог: КартинаПробоя) => {
    setКартина((было) =>
      было?.текст === итог.текст &&
      было.тон === итог.тон &&
      было.показывать === итог.показывать &&
      было.входЕсть === итог.входЕсть &&
      было.входPct === итог.входPct &&
      было.сценарий === итог.сценарий
        ? было
        : итог
    );
  }, []);
  useEffect(() => подключитьМозг(монета.символ, "карточка"), [монета.символ]);
  useEffect(() => {
    const тик = () => {
      const с = скоростьЛенты(монета.символ);
      setЛентаСкор((было) =>
        было.есть === с.естьЛента && было.быстро === с.быстро && Math.abs(было.скорость - с.скорость) < 1
          ? было
          : { скорость: с.скорость, быстро: с.быстро, есть: с.естьЛента }
      );
    };
    тик();
    const id = window.setInterval(тик, 400);
    return () => window.clearInterval(id);
  }, [монета.символ]);
  useEffect(
    () =>
      подписатьсяНаМозг(монета.символ, (в) => {
        if (в.источник !== "карточка") принятьКартину(в.итог);
      }),
    [монета.символ, принятьКартину]
  );
  позицияRef.current = позиция ?? null;
  ордераКарточкиRef.current = ордера;
  плотностиКарточкиRef.current = плотности;
  ценаКартины.current = монета.цена;
  const имя = монета.символ.replace("-USDT", "");
  const изм12 = база12 && монета.цена > 0 ? ((монета.цена - база12) / база12) * 100 : null;
  const livePnl = позиция ? pnlПозиции(позиция, монета.цена) : 0;
  const лонг = позиция ? лонгПозиции(позиция) : true;
  const естьВход = !позиция && ордера.some((о) => {
    const роль = рольОрдера(о);
    return роль === "лимит" || роль === "стоп";
  });

  // Автовход с сетки при вердикте ВХОД.
  useEffect(() => {
    if (чужой) return;
    if (!картина?.входЕсть || !картина.план) return;
    if (!автовходВключён()) return;
    if (!мозгВедёт(монета.символ, "карточка")) return;
    if (позицияRef.current?.колво) return;
    const занят =
      Boolean(позицияRef.current?.колво) ||
      ордераКарточкиRef.current.some((о) => {
        const р = рольОрдера(о);
        return р === "лимит" || р === "стоп" || /^MARKET$/i.test(о.тип);
      });
    let отмена = false;
    void (async () => {
      const рез = await выполнитьАвтовход({
        символ: монета.символ,
        режим,
        цена: картина.лог?.цена || ценаКартины.current || монета.цена,
        план: картина.план!,
        входPct: картина.входPct ?? картина.план!.уверенность,
        доступноUsdt,
        открытыхПозиций,
        занятСимвол: занят,
      });
      if (отмена) return;
      if (рез.ок) {
        setАвтоМетка(`авто ${рез.причина}`);
      } else if (рез.причина !== "кулдаун сигнала" && рез.причина !== "уже шлём") {
        setАвтоМетка(рез.причина);
      }
    })();
    return () => {
      отмена = true;
    };
  }, [картина, режим, монета.символ, монета.цена, доступноUsdt, открытыхПозиций, чужой]);

  // Скальп: импульс не пошёл за 6 минут — закрываем, не держим как свинг.
  useEffect(() => {
    if (!позиция?.колво) {
      сброситьСкальп(монета.символ);
      return;
    }
    if (чужой || !автовходВключён() || !мозгВедёт(монета.символ, "карточка")) return;
    void закрытьПросроченныйСкальп({
      режим,
      символ: монета.символ,
      лонг: лонгПозиции(позиция),
      колво: Math.abs(позиция.колво),
    });
  }, [позиция, режим, монета.символ, монета.цена, чужой]);

  // Уже открытая позиция без стопа или тейка: в авторежиме дописываем их по плану Digash.
  useEffect(() => {
    if (чужой || !позиция?.колво || !автовходВключён()) return;
    if (!мозгВедёт(монета.символ, "карточка")) return;
    const лонгПоз = лонгПозиции(позиция);
    const естьTp = (позиция.tp ?? 0) > 0 || ордера.some((о) => рольОрдера(о, позиция.сторона) === "tp" || (о.tp ?? 0) > 0);
    const естьSl = (позиция.sl ?? 0) > 0 || ордера.some((о) => рольОрдера(о, позиция.сторона) === "sl" || (о.sl ?? 0) > 0);
    if (естьTp && естьSl) return;
    const рынок = монета.цена;
    if (!(рынок > 0) || !(позиция.средняя > 0)) return;
    const atr = картина?.лог?.atr ?? 0;
    const сырой =
      картина?.план && картина.план.вверх === лонгПоз
        ? { sl: картина.план.sl, tp: картина.план.tp }
        : защитаДляПозиции(лонгПоз, позиция.средняя, рынок, atr, картина?.лог?.уровень ?? null, картина?.лог?.плотность ?? null);
    const мин = Math.max((atr > 0 ? atr : рынок * 0.01) * 0.5, рынок * 0.004);
    const sl = лонгПоз ? Math.min(сырой.sl, рынок - мин) : Math.max(сырой.sl, рынок + мин);
    const tp = лонгПоз ? Math.max(сырой.tp, рынок + мин) : Math.min(сырой.tp, рынок - мин);
    void дописатьЗащиту({
      режим,
      символ: монета.символ,
      лонг: лонгПоз,
      колво: Math.abs(позиция.колво),
      sl: естьSl ? 0 : sl,
      tp: естьTp ? 0 : tp,
    });
  }, [позиция, ордера, режим, монета.символ, чужой]);

  useEffect(() => {
    if (!позиция?.колво) return;
    const лишние = однаЗащита(позиция, ордера, позиция.средняя).лишние;
    if (лишние.length) void снятьЛишниеЗащиты(режим, монета.символ, лишние);
  }, [позиция, ордера, монета.символ, режим]);

  // Авто-лимитка отскока: рынок развернулся / стену сняли / мозг передумал — снимаем.
  useEffect(() => {
    const лог = картина?.лог;
    void следитьЗаЛимиткой({
      символ: монета.символ,
      цена: монета.цена,
      плотности,
      естьПозиция: Boolean(позиция?.колво),
      ордера: ордера.map((о) => о.id),
      мозг: лог
        ? { сценарий: картина?.сценарий, вверх: картина?.план?.вверх ?? лог.вверх, стена: лог.стена, плотностьЦена: лог.плотность?.цена }
        : null,
    });
  }, [картина, монета.символ, монета.цена, плотности, позиция, ордера]);

  const нарисоватьСделку = useCallback(() => {
    const свечи = свечиКарточкиRef.current;
    if (!свечи) return;
    const нужные = new Set<string>();
    const добавить = (id: string, price: number, color: string, title: string, lineStyle: number) => {
      if (!(price > 0)) return;
      нужные.add(id);
      const есть = линииКарточкиRef.current.get(id);
      const опции = {
        price,
        color,
        title,
        lineWidth: 1 as const,
        lineStyle,
        axisLabelVisible: true,
        axisLabelColor: color,
        axisLabelTextColor: "#071018",
      };
      if (есть) есть.applyOptions(опции);
      else линииКарточкиRef.current.set(id, свечи.createPriceLine(опции));
    };
    const п = позицияRef.current;
    const защита = однаЗащита(п, ордераКарточкиRef.current, монета.цена);
    if (п) {
      const цвет = livePnl >= 0 ? "#22c55e" : "#f43f5e";
      добавить("pos", п.средняя, цвет, `${лонгПозиции(п) ? "Long" : "Short"} ${форматPnl(pnlПозиции(п, монета.цена))}`, 0);
    }
    if (защита.tp > 0) добавить("защита-tp", защита.tp, "#22c55e", `TP ${форматЦены(защита.tp)}`, 0);
    if (защита.sl > 0) добавить("защита-sl", защита.sl, "#f43f5e", `SL ${форматЦены(защита.sl)}`, 0);
    for (const о of ордераКарточкиRef.current) {
      const роль = рольОрдера(о, п?.сторона);
      if (роль !== "лимит" && роль !== "стоп") continue;
      const цена = ценаОрдера(о);
      const имя = роль === "стоп" ? (о.сторона === "BUY" ? "Stop Buy" : "Stop Sell") : о.сторона === "BUY" ? "Buy" : "Sell";
      добавить(`ord-${о.id}`, цена, о.сторона === "BUY" ? "#38bdf8" : "#fb923c", `${имя} ${форматЦены(цена)}`, 2);
    }
    for (const [id, линия] of линииКарточкиRef.current) {
      if (нужные.has(id)) continue;
      try {
        свечи.removePriceLine(линия);
      } catch {
        /* */
      }
      линииКарточкиRef.current.delete(id);
    }
  }, [монета.цена, livePnl]);
  const нарисоватьСделкуRef = useRef(нарисоватьСделку);
  нарисоватьСделкуRef.current = нарисоватьСделку;

  useEffect(() => {
    нарисоватьСделку();
  }, [нарисоватьСделку, позиция, ордера]);

  useEffect(() => {
    нарисоватьПлотностиRef.current?.(плотности);
  }, [плотности]);

  useEffect(() => {
    if (!холст.current) return;
    let жив = true;
    setБаза12(null);
    let таймерВида = 0;
    let слойПодписей: HTMLDivElement | null = null;
    void (async () => {
      const { CandlestickSeries, ColorType, HistogramSeries, LastPriceAnimationMode, LineSeries, createChart } = await import("lightweight-charts");
      if (!жив || !холст.current) return;
      const вид = читатьВид(монета.символ, таймфрейм);
      const chart = createChart(холст.current, {
        autoSize: true,
        layout: {
          background: { type: ColorType.Solid, color: "transparent" },
          textColor: "#7d8d9d",
          fontSize: 10,
          attributionLogo: false,
        },
        grid: {
          vertLines: { color: "rgba(255,255,255,0.035)" },
          horzLines: { color: "rgba(255,255,255,0.035)" },
        },
        rightPriceScale: {
          borderVisible: false,
          scaleMargins: { top: 0.06, bottom: 0.16 },
          minimumWidth: 56,
        },
        timeScale: {
          borderVisible: false,
          timeVisible: true,
          secondsVisible: false,
          rightOffset: ОТСТУП_СПРАВА,
          barSpacing: вид?.spacing ?? 6,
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
        lastPriceAnimation: LastPriceAnimationMode.OnDataUpdate,
        priceFormat: { type: "price", ...формат },
      });
      свечи.applyOptions({
        autoscaleInfoProvider: (база) => {
          const info = база();
          const защита = однаЗащита(позицияRef.current, ордераКарточкиRef.current, ценаКартины.current);
          const цены = [защита.tp, защита.sl].filter((ц) => ц > 0);
          if (!info?.priceRange || !цены.length) return info;
          const размах = Math.max(info.priceRange.maxValue - info.priceRange.minValue, ценаКартины.current * 0.004);
          const допуск = Math.max(размах * 0.8, ценаКартины.current * 0.012);
          const близкие = цены.filter((ц) => ц >= info.priceRange.minValue - допуск && ц <= info.priceRange.maxValue + допуск);
          if (!близкие.length) return info;
          return {
            ...info,
            priceRange: {
              minValue: Math.min(info.priceRange.minValue, ...близкие),
              maxValue: Math.max(info.priceRange.maxValue, ...близкие),
            },
          };
        },
      });
      свечиКарточкиRef.current = свечи;
      нарисоватьСделкуRef.current();
      const объём = chart.addSeries(HistogramSeries, {
        priceFormat: { type: "volume" },
        priceScaleId: "volume",
        lastValueVisible: false,
        priceLineVisible: false,
      });
      chart.priceScale("volume").applyOptions({
        scaleMargins: { top: 0.84, bottom: 0 },
        borderVisible: false,
      });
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
      холст.current.parentElement?.appendChild(слойПодписей);
      chartRef.current = chart;

      type БарСвечи = { time: UTC; open: number; high: number; low: number; close: number };
      type БарОбъёма = { time: UTC; value: number; color: string };
      const рядСвечей: БарСвечи[] = [];
      const рядОбъёма: БарОбъёма[] = [];
      let грузимИсторию = false;
      let естьЕщё = true;
      let видГотов = false;

      const вБар = (с: Свеча): { свеча: БарСвечи; объём: БарОбъёма } => {
        const time = Math.floor(какМс(с.время) / 1000) as UTC;
        return {
          свеча: { time, open: с.открытие, high: с.максимум, low: с.минимум, close: с.закрытие },
          объём: {
            time,
            value: с.объём,
            color: с.закрытие >= с.открытие ? "rgba(34,197,94,0.4)" : "rgba(244,63,94,0.4)",
          },
        };
      };

      const закрепить12 = async (бары: { time: number; close: number }[]) => {
        const своя = базаЗа12Часов(бары);
        if (своя) {
          if (жив) setБаза12(своя);
          return;
        }
        try {
          const ответЧас = await fetch(
            `/api/svechi?символ=${монета.символ}&таймфрейм=1h&режим=${режим}&лимит=16`,
            { cache: "no-store" }
          );
          const jsonЧас = await ответЧас.json();
          if (!жив || jsonЧас.ошибка) return;
          const часовые = ((jsonЧас.свечи as Свеча[]) ?? []).map((с) => ({
            time: Math.floor(какМс(с.время) / 1000),
            close: с.закрытие,
          }));
          const час = базаЗа12Часов(часовые);
          if (час && жив) setБаза12(час);
        } catch (ошибка) {
          console.warn("[график] 12ч:", ошибка);
        }
      };

      const применитьВид = () => {
        const шкала = chart.timeScale();
        const spacing = вид && вид.spacing >= 3 && вид.spacing <= 40 ? вид.spacing : 6;
        шкала.applyOptions({ rightOffset: ОТСТУП_СПРАВА, barSpacing: spacing });
        const n = рядСвечей.length;
        const поз = вид?.позиция;
        if (typeof поз === "number" && поз > -n && поз < n + 40) шкала.scrollToPosition(поз, false);
        else шкала.scrollToPosition(ОТСТУП_СПРАВА, false);
        const vis = шкала.getVisibleLogicalRange();
        if (!vis || vis.to - vis.from < 8 || vis.to < 1) шкала.scrollToPosition(ОТСТУП_СПРАВА, false);
      };

      const сохранитьВид = () => {
        if (!жив) return;
        писатьВид(монета.символ, таймфрейм, {
          spacing: chart.timeScale().options().barSpacing,
          позиция: chart.timeScale().scrollPosition(),
        });
      };

      let меткаУровней: UTC | null = null;
      const нарисоватьУровни = () => {
        if (!жив) return;
        const данные = свечи.data() as БарУровня[];
        const бары = данные.length ? данные : рядСвечей;
        const конец = бары[бары.length - 1]?.time;
        меткаУровней = конец ?? null;
        const окно = бары.slice(-ОКНО_МОЗГА);
        const рабочий = выбратьРабочийУровень(окно, `${монета.символ}:${таймфрейм}`);
        const уровни = рабочий.горизонты;
        const наклоны = рабочий.наклоны;
        for (let i = 0; i < серииУровней.length; i += 1) {
          const у = уровни[i];
          const серия = серииУровней[i];
          if (!у || !конец || Number(у.time) >= Number(конец)) {
            серия.setData([]);
            continue;
          }
          серия.applyOptions({
            color: у.kind === "high" ? "rgba(251,113,133,0.9)" : "rgba(52,211,153,0.92)",
            lineWidth: 2,
          });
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
          серия.setData([
            { time: время(барСтарта.time), value: н.p0 },
            { time: время(барКонца.time), value: н.p0 + н.slope * (окно.length - 1 - н.i0) },
          ]);
        }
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
        const рабочий = выбратьРабочийУровень(бары.slice(-ОКНО_МОЗГА), `${монета.символ}:${таймфрейм}`);
        const топ = плотностиУЛинии(текущиеПлотности, ценаРабочегоУровня(рабочий), среднийХод(бары.slice(-48) as Parameters<typeof среднийХод>[0]));
        const итог = думать({
          символ: монета.символ,
          источник: "карточка",
          таймфрейм,
          бары,
          объём: объём.data() as readonly { time: number; value: number }[],
          плотности: топ,
          цена: ценаКартины.current,
          свежийСтакан,
        });
        if (итог) принятьКартину(итог);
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
      нарисоватьПлотностиRef.current = нарисоватьПлотности;

      const обновитьПлотности = () => {
        if (!жив) return;
        нарисоватьПлотности(плотностиКарточкиRef.current);
      };

      const догрузитьИсторию = async () => {
        if (!жив || грузимИсторию || !естьЕщё || рядСвечей.length === 0) return;
        грузимИсторию = true;
        const до = Number(рядСвечей[0].time) * 1000;
        try {
          const ответ = await fetch(
            `/api/svechi?символ=${монета.символ}&таймфрейм=${таймфрейм}&режим=${режим}&лимит=240&до=${до}`,
            { cache: "no-store" }
          );
          const json = await ответ.json();
          if (!жив || json.ошибка) return;
          const старше = ((json.свечи as Свеча[]) ?? [])
            .map(вБар)
            .filter((б) => б.свеча.time < рядСвечей[0].time);
          естьЕщё = Boolean(json.естьЕщё) && старше.length > 0;
          if (!старше.length) return;
          const было = chart.timeScale().getVisibleLogicalRange();
          рядСвечей.unshift(...старше.map((б) => б.свеча));
          рядОбъёма.unshift(...старше.map((б) => б.объём));
          свечи.setData(рядСвечей);
          объём.setData(рядОбъёма);
          нарисоватьУровни();
          нарисоватьПлотности();
          void закрепить12(рядСвечей);
          if (было) {
            chart.timeScale().setVisibleLogicalRange({
              from: было.from + старше.length,
              to: было.to + старше.length,
            });
          }
        } catch (ошибка) {
          console.warn("[график] история:", ошибка);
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

      const ответ = await fetch(
        `/api/svechi?символ=${монета.символ}&таймфрейм=${таймфрейм}&режим=${режим}&лимит=240`,
        { cache: "no-store" }
      );
      const json = await ответ.json();
      if (!жив || json.ошибка) return;
      for (const с of (json.свечи as Свеча[]) ?? []) {
        const б = вБар(с);
        рядСвечей.push(б.свеча);
        рядОбъёма.push(б.объём);
      }
      свечи.setData(рядСвечей);
      объём.setData(рядОбъёма);
      void закрепить12(рядСвечей);
      нарисоватьУровни();
      применитьВид();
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
          источник: "карточка",
          таймфрейм,
          бары: барыКартины,
          объём: объём.data() as readonly { time: number; value: number }[],
          плотности: плотностиУЛинии(
            текущиеПлотности,
            ценаРабочегоУровня(выбратьРабочийУровень(барыКартины.slice(-ОКНО_МОЗГА), `${монета.символ}:${таймфрейм}`)),
            среднийХод(барыКартины.slice(-48) as Parameters<typeof среднийХод>[0])
          ),
          цена: ценаКартины.current,
          свежийСтакан: false,
        });
        if (итог) принятьКартину(итог);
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
        ? {
            time: последняя.time,
            open: последняя.open,
            high: последняя.high,
            low: последняя.low,
            close: последняя.close,
            volume: рядОбъёма[рядОбъёма.length - 1]?.value ?? 0,
          }
        : null;
      onСерия(монета.символ, свечи, объём, бар);
      обновитьПлотности();
      // стакан идёт по WS с родителя; REST больше не крутим
    })();
    return () => {
      жив = false;
      нарисоватьПлотностиRef.current = null;
      window.clearTimeout(таймерВида);
      слойПодписей?.remove();
      слойПодписей = null;
      try {
        const chart = chartRef.current;
        if (chart) {
          писатьВид(монета.символ, таймфрейм, {
            spacing: chart.timeScale().options().barSpacing,
            позиция: chart.timeScale().scrollPosition(),
          });
        }
      } catch {
        /* график уже снят */
      }
      onСерия(монета.символ, null, null, null);
      свечиКарточкиRef.current = null;
      линииКарточкиRef.current.clear();
      chartRef.current?.remove();
      chartRef.current = null;
    };
  }, [монета.символ, таймфрейм, режим, onСерия]);

  return (
    <article className={`карточка ${позиция ? "карточка-позиция" : естьВход ? "карточка-вход" : ""}`}>
      <header className="шапка">
        <div className="шапка-ряд">
          <Иконка база={имя} url={монета.иконка} />
          <div className="шапка-имя">{имя}</div>
          <div className={`шапка-цена числа ${изм12 == null ? "text-slate-200" : изм12 >= 0 ? "text-emerald-400" : "text-rose-400"}`}>{форматЦены(монета.цена)}</div>
          <span
            className={`шапка-лента числа${лентаСкор.быстро ? " шапка-лента-быстро" : ""}`}
            title="скорость ленты сделок за 5 с, USDT/с"
          >
            <em>лента</em> {лентаСкор.есть && лентаСкор.скорость > 0 ? `${форматПлотности(лентаСкор.скорость)}/с` : "—"}
          </span>
          <span className="шапка-черта" aria-hidden="true" />
          <div className="шапка-статы числа">
            <span><em>Об</em> {форматЧисла(монета.оборотUsdt)}</span>
            <span><em>12ч</em> <b className={изм12 == null ? "" : цветИзм(изм12)} title="изменение цены за 12 часов">{изм12 == null ? "—" : `${изм12.toFixed(2)}%`}</b></span>
            <span><em>Вол</em> {монета.волатильность.toFixed(2)}%</span>
            <span><em>Корр</em> <b className={Math.abs(монета.корреляцияBtc) < 0.45 ? "text-emerald-400" : ""}>{монета.корреляцияBtc.toFixed(2)}</b></span>
          </div>
          <div className="шапка-тф">
            {ТАЙМФРЕЙМЫ.map((тф) => (
              <button key={тф} className="тф" data-on={таймфрейм === тф} onClick={() => onТаймфрейм(тф)}>
                {тф}
              </button>
            ))}
            <button
              className={`избранное-кнопка ${избранная ? "избранное-кнопка-он" : ""}`}
              aria-label={избранная ? "убрать из избранного" : "в избранное"}
              title={избранная ? "убрать из избранного" : "в избранное"}
              onClick={onИзбранное}
            >
              ★
            </button>
            <button className="полный" aria-label="полноэкранный график" title="Торговый график" onClick={onПолный}>
              <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M8 3H5a2 2 0 0 0-2 2v3M16 3h3a2 2 0 0 1 2 2v3M8 21H5a2 2 0 0 1-2-2v-3M16 21h3a2 2 0 0 0 2-2v-3" />
              </svg>
            </button>
          </div>
        </div>
        {картина?.показывать ? (
          <div
            className={`картина числа картина-${картина.тон}${картина.вниз ? " картина-вниз" : ""}${картина.входЕсть ? " картина-вход" : ""}`}
            title={
              картина.план
                ? `Digash · ${картина.план.вверх ? "LONG" : "SHORT"} ${картина.план.сценарий} ${картина.входPct}%\nSL за ${картина.план.якорьSl}: ${картина.план.sl}\nTP перед ${картина.план.якорьTp}: ${картина.план.tp}`
                : картина.текст
            }
          >
            {позиция?.колво && картина.входЕсть ? `${лонг ? "↑" : "↓"} в сделке · скальп` : картина.текст}
            {автоМетка ? <span className="картина-авто"> · {автоМетка}</span> : null}
          </div>
        ) : null}
      </header>
      <div className="график">
        {позиция ? (
          <div className={`карточка-сделка числа ${livePnl >= 0 ? "карточка-сделка-плюс" : "карточка-сделка-минус"}`}>
            <span className="карточка-сделка-сторона">{лонг ? "Long" : "Short"} {позиция.плечо || ""}{позиция.плечо ? "x" : ""}</span>
            <span>Кол-во {Math.abs(позиция.колво)}</span>
            <span>Ср. {форматЦены(позиция.средняя)}</span>
            <span className="карточка-сделка-pnl">PnL {форматPnl(livePnl)}</span>
          </div>
        ) : null}
        <div ref={холст} className="график-холст" />
      </div>
    </article>
  );
}

export default function Страница() {
  const [режим, setРежим] = useState<Режим>("demo");
  const [рынок, setРынок] = useState<Монета[]>([]);
  const [тф, setТф] = useState<Record<string, Таймфрейм>>({});
  const [баланс, setБаланс] = useState({ эквити: 0, доступно: 0, нереализовано: 0, кошелёк: 0, вДеле: 0, устарело: "" });
  const [итогPnl, setИтогPnl] = useState<ИтогСчёта | null>(null);
  const балансДебаунс = useRef(0);
  const [автовходВкл, setАвтовходВкл] = useState(() => автовходВключён());
  const [сделки, setСделки] = useState<СделкаИстории[]>([]);
  const [историяГрузим, setИсторияГрузим] = useState(true);
  const [историяОшибка, setИсторияОшибка] = useState("");
  const [поток, setПоток] = useState(false);
  const [пинг, setПинг] = useState<number | null>(null);
  const [полный, setПолный] = useState<string | null>(null);
  const [стартГрафика, setСтартГрафика] = useState<{
    символ: string;
    свечи: { time: number; open: number; high: number; low: number; close: number }[];
    объём: { time: number; value: number; color?: string }[];
  } | null>(null);
  const [событиеСчёта, setСобытиеСчёта] = useState<СобытиеСчёта | null>(null);
  const [позиции, setПозиции] = useState<ПозицияТерминала[]>([]);
  const [ордера, setОрдера] = useState<ОрдерТерминала[]>([]);
  const [счётЖив, setСчётЖив] = useState(false);
  const [плотности, setПлотности] = useState<Record<string, ПлотностьСтакана[]>>({});
  const [каталог, setКаталог] = useState<КаталогПункт[]>([]);
  const [избранные, setИзбранные] = useState<string[]>([]);
  const [бектестОткрыт, setБектестОткрыт] = useState(false);
  const [внеТопа, setВнеТопа] = useState<Монета | null>(null);
  const тфRef = useRef(тф);
  const полныйRef = useRef<string | null>(null);
  const полныйПрочитан = useRef(false);
  const топRef = useRef<Монета[]>([]);
  const позицииRef = useRef<ПозицияТерминала[]>([]);
  const ордераRef = useRef<ОрдерТерминала[]>([]);
  const серииСвечей = useRef<Record<string, СерияСвечей | null>>({});
  const серииОбъёма = useRef<Record<string, СерияОбъёма | null>>({});
  const последние = useRef<Record<string, ЖивойБар | null>>({});
  const ценыОжидание = useRef<Record<string, number>>({});
  const кадрЦен = useRef(0);
  const счётНомер = useRef(0);
  const счётЗапрос = useRef(0);
  const счётДебаунс = useRef(0);
  const историяТаймеры = useRef<number[]>([]);
  const историяЗапрос = useRef(0);
  const сделкиЕстьRef = useRef(false);
  const историяДебаунс = useRef(0);
  const входыWsRef = useRef<Map<string, { цена: number; колво: number; время: number }>>(new Map());

  useEffect(() => {
    setИзбранные(читатьИзбранные());
  }, []);

  useEffect(() => {
    const сохранён = читатьПолный();
    if (сохранён) setПолный(сохранён);
    else полныйПрочитан.current = true;
  }, []);

  useEffect(() => {
    полныйRef.current = полный;
    if (полный) полныйПрочитан.current = true;
    if (!полныйПрочитан.current) return;
    писатьПолный(полный);
    if (!полный) setВнеТопа(null);
  }, [полный]);

  useEffect(() => {
    тфRef.current = тф;
  }, [тф]);

  const выложитьСетку = useCallback((топ?: Монета[], поз?: ПозицияТерминала[], орд?: ОрдерТерминала[]) => {
    const следующийТоп = топ ?? топRef.current;
    const следующиеПоз = поз ?? позицииRef.current;
    const следующиеОрд = орд ?? ордераRef.current;
    if (топ) топRef.current = топ;
    if (поз) позицииRef.current = поз;
    if (орд) ордераRef.current = орд;
    setРынок((живой) => собратьСетку(следующийТоп, следующиеПоз, живой, следующиеОрд));
  }, []);

  useEffect(() => {
    позицииRef.current = позиции;
    ордераRef.current = ордера;
    выложитьСетку();
  }, [позиции, ордера, выложитьСетку]);

  const запомнитьСерию = useCallback((символ: string, свечи: СерияСвечей | null, объём: СерияОбъёма | null, бар: ЖивойБар | null, ключ?: string) => {
    const k = ключ ?? символ;
    серииСвечей.current[k] = свечи;
    серииОбъёма.current[k] = объём;
    if (!свечи) {
      delete серииСвечей.current[k];
      delete серииОбъёма.current[k];
      if (!ключ) delete последние.current[символ];
      return;
    }
    const живой = последние.current[символ];
    if (бар && живой && живой.time === бар.time) {
      const смешанный: ЖивойБар = {
        time: бар.time,
        open: бар.open,
        high: Math.max(бар.high, живой.high),
        low: Math.min(бар.low, живой.low),
        close: живой.close,
        volume: Math.max(бар.volume, живой.volume),
      };
      последние.current[символ] = смешанный;
      свечи.update({
        time: смешанный.time,
        open: смешанный.open,
        high: смешанный.high,
        low: смешанный.low,
        close: смешанный.close,
      });
      объём?.update({
        time: смешанный.time,
        value: смешанный.volume,
        color: смешанный.close >= смешанный.open ? "rgba(34,197,94,0.4)" : "rgba(244,63,94,0.4)",
      });
    } else if (живой && бар && живой.time > бар.time) {
      свечи.update({
        time: живой.time,
        open: живой.open,
        high: живой.high,
        low: живой.low,
        close: живой.close,
      });
    } else if (бар) {
      последние.current[символ] = бар;
    }
  }, []);

  const слитьЦену = useCallback((символ: string, цена: number) => {
    ценыОжидание.current[символ] = цена;
    if (кадрЦен.current) return;
    // В фоновой вкладке requestAnimationFrame не срабатывает — без таймера цены замирали на часы.
    let кадр = 0;
    let таймер = 0;
    const слить = () => {
      window.cancelAnimationFrame(кадр);
      window.clearTimeout(таймер);
      кадрЦен.current = 0;
      const пачка = ценыОжидание.current;
      ценыОжидание.current = {};
      setРынок((текущий) =>
        текущий.map((м) => (пачка[м.символ] != null ? { ...м, цена: пачка[м.символ] } : м))
      );
      const открытый = полныйRef.current;
      if (открытый && пачка[открытый] != null) {
        setВнеТопа((был) => (был && был.символ === открытый ? { ...был, цена: пачка[открытый] } : был));
        setКаталог((список) =>
          список.some((м) => м.символ === открытый)
            ? список.map((м) => (м.символ === открытый ? { ...м, цена: пачка[открытый] } : м))
            : список
        );
      }
    };
    кадр = window.requestAnimationFrame(слить);
    таймер = window.setTimeout(слить, 250);
    кадрЦен.current = таймер || кадр || 1;
  }, []);

  const применитьТик = useCallback((символ: string, цена: number, объём: number, времяМс: number) => {
    if (!цена) return;
    const текущийТф = тфRef.current[символ] ?? "1m";
    const time = Math.floor(открытиеСвечи(времяМс, текущийТф) / 1000) as UTC;
    const был = последние.current[символ];
    let бар: ЖивойБар;
    if (!был || был.time < time) {
      бар = { time, open: цена, high: цена, low: цена, close: цена, volume: объём };
    } else if (был.time === time) {
      бар = {
        time,
        open: был.open,
        high: Math.max(был.high, цена),
        low: Math.min(был.low, цена),
        close: цена,
        volume: объём > 0 ? был.volume + объём : был.volume,
      };
    } else {
      return;
    }
    последние.current[символ] = бар;
    const свеча = { time: бар.time, open: бар.open, high: бар.high, low: бар.low, close: бар.close };
    const столбик = { time: бар.time, value: бар.volume, color: бар.close >= бар.open ? "rgba(34,197,94,0.4)" : "rgba(244,63,94,0.4)" };
    серииСвечей.current[символ]?.update(свеча);
    серииСвечей.current[`${символ}#т`]?.update(свеча);
    серииОбъёма.current[символ]?.update(столбик);
    серииОбъёма.current[`${символ}#т`]?.update(столбик);
    слитьЦену(символ, цена);
  }, [слитьЦену]);

  const загрузитьРынок = useCallback(async (текущийРежим: Режим) => {
    try {
      const ответ = await fetch(`/api/rynok?режим=${текущийРежим}`, { cache: "no-store" });
      const json = await ответ.json();
      if (json.ошибка) throw new Error(json.ошибка);
      const монеты = (json.монеты as Монета[]) ?? [];
      const сыройКаталог = (json.каталог as КаталогПункт[] | undefined) ?? [];
      if (сыройКаталог.length) setКаталог(сыройКаталог);
      топRef.current = монеты.slice(0, 9);
      выложитьСетку(топRef.current, позицииRef.current);
      setТф((прошлый) => {
        let изменился = false;
        const следующий = { ...прошлый };
        for (const монета of [...монеты.slice(0, 9), ...позицииRef.current]) {
          const символ = "символ" in монета ? монета.символ : "";
          if (символ && !следующий[символ]) {
            следующий[символ] = "1m";
            изменился = true;
          }
        }
        return изменился ? следующий : прошлый;
      });
    } catch (ошибка) {
      console.warn("[фронт] рынок:", ошибка);
      if (!топRef.current.length) window.setTimeout(() => void загрузитьРынокRef.current(текущийРежим), 15_000);
    }
  }, [выложитьСетку]);
  const загрузитьРынокRef = useRef(загрузитьРынок);
  загрузитьРынокRef.current = загрузитьРынок;

  const загрузитьБаланс = useCallback(async (текущийРежим: Режим) => {
    try {
      const ответ = await fetch(`/api/balans?режим=${текущийРежим}`, { cache: "no-store" });
      const json = await ответ.json();
      if (json.ошибка) {
        // Биржа на паузе и запаса нет — оставляем что было, но показываем причину.
        setБаланс((был) => ({ ...был, устарело: String(json.ошибка) }));
        return;
      }
      setБаланс({
        эквити: Number(json.эквити ?? 0),
        доступно: Number(json.доступно ?? 0),
        нереализовано: Number(json.нереализовано ?? 0),
        кошелёк: Number(json.баланс ?? 0),
        вДеле: Number(json.вДеле ?? 0),
        устарело: json.устарело
          ? `биржа на паузе, показан баланс на ${new Date(Number(json.время)).toLocaleTimeString("ru-RU")}`
          : "",
      });
    } catch (ошибка) {
      console.warn("[фронт] баланс:", ошибка);
    }
  }, []);

  /** WS шлёт кошелёк без маржи позиций — эквити берём только из REST. */
  const запроситьБаланс = useCallback(
    (текущийРежим: Режим) => {
      window.clearTimeout(балансДебаунс.current);
      балансДебаунс.current = window.setTimeout(() => void загрузитьБаланс(текущийРежим), 1200);
    },
    [загрузитьБаланс]
  );

  const загрузитьИтогPnl = useCallback(async (текущийРежим: Режим, срочно = false) => {
    try {
      const params = new URLSearchParams({ режим: текущийРежим, итог: "1" });
      if (срочно) params.set("срочно", "1");
      const ответ = await fetch(`/api/istoria?${params}`, { cache: "no-store" });
      const json = await ответ.json();
      if (json.итог) setИтогPnl(json.итог);
    } catch (ошибка) {
      console.warn("[фронт] итог PnL:", ошибка);
    }
  }, []);

  const загрузитьСчёт = useCallback(async (текущийРежим: Режим) => {
    const мой = ++счётЗапрос.current;
    try {
      // Монеты с входным ордером тоже: лимитка могла исполниться, а общий список позиций demo пуст.
      const известные = [...new Set([...позицииRef.current.map((п) => п.символ), ...ордераRef.current.map((о) => о.символ)])].slice(0, 6);
      const params = new URLSearchParams({ режим: текущийРежим });
      if (известные.length) params.set("проверить", известные.join(","));
      const ответ = await fetch(`/api/torg?${params}`, { cache: "no-store" });
      const json = await ответ.json();
      if (мой !== счётЗапрос.current) return;
      if (json.ошибка) throw new Error(json.ошибка);
      const поз = ((json.позиции as ПозицияТерминала[]) ?? []).filter((п) => п.колво);
      const орд = безСнятых((json.ордера as ОрдерТерминала[]) ?? []).filter((о) => живойОрдерКлиент(о.статус));
      setПозиции(поз);
      setОрдера(орд);
      позицииRef.current = поз;
      ордераRef.current = орд;
      выложитьСетку(топRef.current, поз);
      window.localStorage.setItem(ключСчёта(текущийРежим), JSON.stringify({ позиции: поз, ордера: орд, время: Date.now() }));
    } catch (ошибка) {
      if (мой !== счётЗапрос.current) return;
      console.warn("[фронт] счёт:", ошибка);
    }
  }, [выложитьСетку]);

  /** Терминал снял монету с биржи — это точнее общего списка позиций (он у demo бывает пустым). */
  const принятьСчётМонеты = useCallback(
    (символ: string, поз: ПозицияТерминала[], орд: ОрдерТерминала[]) => {
      const подписьП = (п: ПозицияТерминала) => `${п.сторона}|${п.колво}|${п.средняя}|${п.ликвидация}|${п.tp ?? 0}|${п.sl ?? 0}`;
      const подписьО = (о: ОрдерТерминала) => `${о.id}|${о.цена}|${о.стоп}|${о.колво}|${о.tp ?? 0}|${о.sl ?? 0}`;
      const свои = поз.filter((п) => п.колво && п.символ === символ);
      const своиО = безСнятых(орд).filter((о) => о.символ === символ && живойОрдерКлиент(о.статус));
      const былиП = позицииRef.current.filter((п) => п.символ === символ);
      const былиО = ордераRef.current.filter((о) => о.символ === символ);
      const тоЖе = (а: string[], б: string[]) => а.length === б.length && а.sort().join() === б.sort().join();
      const позОк = тоЖе(свои.map(подписьП), былиП.map(подписьП));
      const ордОк = тоЖе(своиО.map(подписьО), былиО.map(подписьО));
      if (позОк && ордОк) return;
      if (!позОк) {
        const след = [...позицииRef.current.filter((п) => п.символ !== символ), ...свои];
        позицииRef.current = след;
        setПозиции(след);
        if (!свои.length && былиП.length) {
          сброситьЗащиту(символ);
          if (!своиО.some((о) => ["лимит", "стоп"].includes(рольОрдера(о)))) писатьПлан(символ, 0, 0);
        }
      }
      if (!ордОк) {
        const след = [...ордераRef.current.filter((о) => о.символ !== символ), ...своиО];
        ордераRef.current = след;
        setОрдера(след);
      }
    },
    []
  );

  const запроситьСчёт = useCallback(
    (текущийРежим: Режим) => {
      window.clearTimeout(счётДебаунс.current);
      счётДебаунс.current = window.setTimeout(() => void загрузитьСчёт(текущийРежим), 500);
    },
    [загрузитьСчёт]
  );

  const загрузитьИсторию = useCallback(async (текущийРежим: Режим, тихий = false, срочно = false) => {
    const мой = ++историяЗапрос.current;
    if (!тихий && !сделкиЕстьRef.current) setИсторияГрузим(true);
    try {
      const params = new URLSearchParams({ режим: текущийРежим });
      if (срочно) params.set("срочно", "1");
      const ответ = await fetch(`/api/istoria?${params}`, { cache: "no-store" });
      const json = await ответ.json();
      if (мой !== историяЗапрос.current) return [];
      const список = ((json.сделки as СделкаИстории[]) ?? []).filter((с) => с.символ);
      if (список.length) {
        setСделки(список);
        сделкиЕстьRef.current = true;
        setИсторияОшибка("");
      } else if (!сделкиЕстьRef.current) {
        setСделки([]);
        setИсторияОшибка(json.ошибка ? String(json.ошибка) : "");
      }
      return список;
    } catch (ошибка) {
      if (мой === историяЗапрос.current && !тихий) {
        setИсторияОшибка(ошибка instanceof Error ? ошибка.message : "Нет истории");
      }
      return [];
    } finally {
      if (мой === историяЗапрос.current) setИсторияГрузим(false);
    }
  }, []);

  const запроситьИсторию = useCallback(
    (текущийРежим: Режим, срочно = false) => {
      window.clearTimeout(историяДебаунс.current);
      историяДебаунс.current = window.setTimeout(() => {
        void загрузитьИсторию(текущийРежим, true, срочно);
      }, срочно ? 350 : 900);
    },
    [загрузитьИсторию]
  );

  const обновитьПослеСделки = useCallback(
    (текущийРежим: Режим) => {
      void загрузитьСчёт(текущийРежим);
      void загрузитьБаланс(текущийРежим);
      for (const id of историяТаймеры.current) window.clearTimeout(id);
      историяТаймеры.current = [];
      // Сразу + ещё раз: биржа иногда отдаёт fill/income с задержкой (особенно SL/TP).
      const попытки = [400, 3500];
      for (const задержка of попытки) {
        const id = window.setTimeout(() => {
          void загрузитьИсторию(текущийРежим, true, true);
        }, задержка);
        историяТаймеры.current.push(id);
      }
      историяТаймеры.current.push(window.setTimeout(() => void загрузитьИтогPnl(текущийРежим, true), 3000));
    },
    [загрузитьСчёт, загрузитьБаланс, загрузитьИсторию, загрузитьИтогPnl]
  );

  // Эквити меняется с ценой (нереализованный PnL) — WS его не шлёт, освежаем REST.
  useEffect(() => {
    setИтогPnl(null);
    void загрузитьИтогPnl(режим);
    const таймерИтога = window.setInterval(() => {
      if (!document.hidden) void загрузитьИтогPnl(режим);
    }, 60_000);
    return () => {
      window.clearInterval(таймерИтога);
    };
  }, [режим, загрузитьБаланс, загрузитьИтогPnl]);

  useEffect(() => {
    const сохранённый = window.localStorage.getItem("режим-биржи");
    if (сохранённый === "live" || сохранённый === "demo") setРежим(сохранённый);
    try {
      const сырой = window.localStorage.getItem("таймфреймы");
      if (сырой) {
        const з = JSON.parse(сырой) as Record<string, Таймфрейм>;
        if (з && typeof з === "object") {
          const минутки: Record<string, Таймфрейм> = {};
          for (const символ of Object.keys(з)) минутки[символ] = "1m";
          setТф(минутки);
        }
      }
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    window.localStorage.setItem("режим-биржи", режим);
    if (Object.keys(тф).length) window.localStorage.setItem("таймфреймы", JSON.stringify(тф));
  }, [режим, тф]);

  useEffect(() => {
    // Сделки другого счёта не показываем: пустая история нового режима не должна оставлять старый список.
    сделкиЕстьRef.current = false;
    setСделки([]);
    void загрузитьИсторию(режим, false);
    // Закрытия сделок приходят по WS (и тогда история грузится сразу) — фоновая сверка редкая.
    // Скрытая вкладка не опрашивает: несколько открытых вкладок не умножают запросы к бирже.
    const таймер = window.setInterval(() => {
      if (document.hidden) return;
      void загрузитьИсторию(режим, true, false);
    }, 30_000);
    return () => {
      window.clearInterval(таймер);
      window.clearTimeout(историяДебаунс.current);
      for (const id of историяТаймеры.current) window.clearTimeout(id);
      историяТаймеры.current = [];
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [режим]);

  useEffect(() => {
    try {
      const сырой = window.localStorage.getItem(ключСчёта(режим));
      if (!сырой) return;
      const кэш = JSON.parse(сырой) as { позиции?: ПозицияТерминала[]; ордера?: ОрдерТерминала[] };
      const поз = (кэш.позиции ?? []).filter((п) => п.колво);
      const орд = безСнятых(кэш.ордера ?? []).filter((о) => живойОрдерКлиент(о.статус));
      setПозиции(поз);
      setОрдера(орд);
      позицииRef.current = поз;
      ордераRef.current = орд;
      if (поз.length) выложитьСетку(топRef.current, поз);
    } catch {
      /* ignore */
    }
  }, [режим, выложитьСетку]);

  useEffect(() => {
    return наСнятие((ids) => {
      const убрать = new Set(ids);
      setОрдера((прошлые) => {
        if (!прошлые.some((о) => убрать.has(о.id))) return прошлые;
        const след = прошлые.filter((о) => !убрать.has(о.id));
        ордераRef.current = след;
        return след;
      });
    });
  }, []);

  useEffect(() => {
    void загрузитьРынок(режим);
    void загрузитьСчёт(режим);
    const рынокТаймер = window.setInterval(() => void загрузитьРынок(режим), 5 * 60 * 1000);
    return () => {
      window.clearInterval(рынокТаймер);
      window.clearTimeout(счётДебаунс.current);
    };
  }, [режим, загрузитьРынок, загрузитьСчёт]);

  // Поток счёта жив — ордера и позиции идут по WS, REST раз в 5 минут для сверки. Нет потока — сверяем чаще.
  useEffect(() => {
    const таймер = window.setInterval(() => {
      if (!document.hidden) void загрузитьСчёт(режим);
    }, счётЖив ? 5 * 60_000 : 20_000);
    return () => window.clearInterval(таймер);
  }, [режим, счётЖив, загрузитьСчёт]);

  const разобратьПакет = useCallback((текст: string) => {
    try {
      const пакет = JSON.parse(текст) as {
        служебное?: string;
        dataType?: string;
        e?: string;
        a?: { B?: { a?: string; wb?: string; cw?: string }[] };
        data?: unknown;
      };
      if (пакет.служебное === "онлайн") {
        setПоток(true);
        return;
      }
      if (пакет.e === "ACCOUNT_UPDATE" || пакет.e === "ORDER_TRADE_UPDATE" || пакет.e === "ORDER_UPDATE" || (пакет.data && typeof пакет.data === "object" && "e" in (пакет.data as object))) {
        счётНомер.current += 1;
        const событие = событиеСчётаИзПакета(пакет as Record<string, unknown>, счётНомер.current);
        if (событие) {
          if (событие.e === "ACCOUNT_UPDATE") {
            const usdt = пакет.a?.B?.find((б) => б.a === "USDT" || б.a === "VST") ??
              ((пакет as { data?: { a?: { B?: { a?: string; wb?: string; cw?: string }[] } } }).data?.a?.B ?? []).find((б) => б.a === "USDT" || б.a === "VST");
            // В ACCOUNT_UPDATE только кошелёк (wb) и cross wallet (cw) — свободной маржи там нет.
            // «Доступно» берём из REST после сделки, иначе размер авто-входа считался бы от занятой маржи.
            const кошелёк = числоСчёта(usdt?.wb);
            if (usdt && кошелёк) {
              setБаланс((был) => ({
                ...был,
                кошелёк,
                эквити: кошелёк + был.нереализовано,
                устарело: "",
              }));
            }
            if (событие.позиции?.length) {
              const были = позицииRef.current;
              setПозиции((прошлые) => {
                const карта = new Map(прошлые.map((п) => [ключПозиции(п), п]));
                for (const п of событие.позиции!) {
                  if (!п.колво) {
                    карта.delete(ключПозиции(п));
                    continue;
                  }
                  // В WS нет ликвидации и вложенных TP/SL — не затираем их нулями.
                  const был = карта.get(ключПозиции(п));
                  карта.set(ключПозиции(п), {
                    ...п,
                    ликвидация: п.ликвидация > 0 ? п.ликвидация : (был?.ликвидация ?? 0),
                    tp: (п.tp ?? 0) > 0 ? п.tp : был?.tp,
                    sl: (п.sl ?? 0) > 0 ? п.sl : был?.sl,
                  });
                }
                const след = [...карта.values()];
                позицииRef.current = след;
                return след;
              });
              выложитьСетку();
              const закрытые = событие.позиции.filter(
                (п) => !п.колво && были.some((б) => ключПозиции(б) === ключПозиции(п) && б.колво)
              );
              for (const п of закрытые) {
                сброситьЗащиту(п.символ);
                const входЖдёт = ордераRef.current.some((о) => о.символ === п.символ && ["лимит", "стоп"].includes(рольОрдера(о)));
                if (!входЖдёт) писатьПлан(п.символ, 0, 0);
              }
              if (закрытые.length) обновитьПослеСделки(режим);
            }
          }
          if (событие.ордер && !(живойОрдерКлиент(событие.ордер.статус) && ордерСнят(событие.ордер.id))) {
            const ордер = событие.ордер;
            setОрдера((прошлые) => {
              const был = прошлые.find((о) => о.id === ордер.id);
              const без = прошлые.filter((о) => о.id !== ордер.id);
              const свежий = {
                ...ордер,
                tp: (ордер.tp ?? 0) > 0 ? ордер.tp : был?.tp,
                sl: (ордер.sl ?? 0) > 0 ? ордер.sl : был?.sl,
                ...(ордер.закрытие || был?.закрытие ? { закрытие: true } : {}),
              };
              const след = живойОрдерКлиент(ордер.статус) ? [...без, свежий] : без;
              ордераRef.current = след;
              return след;
            });
            if (/FILL/i.test(ордер.статус)) {
              const внутренний = какОбъект(пакет.data);
              const сыройОрдер = какОбъект(пакет.o ?? внутренний.o ?? пакет.order ?? внутренний.order);
              const ключВхода = `${ордер.символ}:${ордер.позиция || "BOTH"}`;
              const ценаИсп =
                числоСчёта(сыройОрдер.avgPrice ?? сыройОрдер.ap) ||
                числоСчёта(сыройОрдер.price ?? сыройОрдер.p) ||
                ордер.цена;
              const колвоИсп =
                числоСчёта(сыройОрдер.executedQty ?? сыройОрдер.z) ||
                числоСчёта(сыройОрдер.origQty ?? сыройОрдер.q) ||
                ордер.колво;
              const pnl = числоСчёта(сыройОрдер.realizedPnl ?? сыройОрдер.realisedPnl ?? сыройОрдер.rp);
              const вход = входыWsRef.current.get(ключВхода);

              if (Math.abs(pnl) < 1e-12 && ценаИсп > 0) {
                // Открытие / доливка — запоминаем вход для круга.
                const был = вход;
                if (был && Math.abs(Date.now() - был.время) < 120_000) {
                  const сумма = был.колво + Math.abs(колвоИсп);
                  входыWsRef.current.set(ключВхода, {
                    цена: сумма > 0 ? (был.цена * был.колво + ценаИсп * Math.abs(колвоИсп)) / сумма : ценаИсп,
                    колво: сумма,
                    время: Date.now(),
                  });
                } else {
                  входыWsRef.current.set(ключВхода, { цена: ценаИсп, колво: Math.abs(колвоИсп), время: Date.now() });
                }
              } else {
                const сделка = сделкаИзWsОрдера(сыройОрдер, вход);
                if (сделка) {
                  setСделки((прошлые) => влитьСделку(прошлые, сделка));
                  сделкиЕстьRef.current = true;
                  входыWsRef.current.delete(ключВхода);
                }
              }
              обновитьПослеСделки(режим);
            }
          }
          setСобытиеСчёта(событие);
          return;
        }
      }
      if (пакет.e === "ACCOUNT_UPDATE") return;
      const тип = пакет.dataType ?? "";
      const сырые = пакет.data;
      if (!тип || сырые == null) return;
      if (тип.endsWith("@ticker")) {
        const данные = какОбъект(сырые);
        const пара = String(данные.s ?? тип.split("@")[0]);
        const цена = Number(данные.c);
        setРынок((текущий) =>
          текущий.map((м) =>
            м.символ === пара
              ? {
                  ...м,
                  цена: цена || м.цена,
                  изменение24ч: Number(данные.P ?? м.изменение24ч),
                  оборотUsdt: Number(данные.q ?? м.оборотUsdt) || м.оборотUsdt,
                }
              : м
          )
        );
        if (цена) применитьТик(пара, цена, 0, Number(данные.E ?? Date.now()));
      } else if (тип.endsWith("@lastPrice")) {
        const данные = какОбъект(сырые);
        const пара = String(данные.s ?? тип.split("@")[0]);
        const цена = Number(данные.c ?? данные.p);
        применитьТик(пара, цена, 0, Number(данные.T ?? Date.now()));
      } else if (тип.endsWith("@trade")) {
        const пара = тип.split("@")[0];
        const список = Array.isArray(сырые) ? сырые : [сырые];
        опубликоватьРынок(пара, { тип: "сделка", данные: список });
        for (const элемент of список) {
          const данные = какОбъект(элемент);
          const время = Number(данные.T ?? Date.now());
          записатьСделку(пара, Number(данные.p), Number(данные.q ?? 0), время, данные.m === true || данные.m === "true");
          применитьТик(пара, Number(данные.p), Number(данные.q ?? 0), время);
        }
      } else if (тип.includes("@kline_")) {
        const пара = тип.split("@")[0];
        const нужный = тфRef.current[пара] ?? "1m";
        if (!тип.includes(`kline_${нужный}`)) return;
        const список = Array.isArray(сырые) ? сырые : [сырые];
        for (const элемент of список) {
          const к = какОбъект((элемент as { K?: unknown }).K ?? элемент);
          const сыроеВремя = Number(к.t ?? к.T);
          if (!сыроеВремя) continue;
          const time = Math.floor(открытиеСвечи(сыроеВремя, нужный) / 1000) as UTC;
          const живой = последние.current[пара];
          const бар: ЖивойБар = {
            time,
            open: Number(к.o ?? к.open),
            high: Math.max(Number(к.h ?? к.high), живой?.time === time ? живой.high : 0),
            low: (() => {
              const лой = Number(к.l ?? к.low);
              return живой?.time === time ? Math.min(лой, живой.low) : лой;
            })(),
            close: живой?.time === time ? живой.close : Number(к.c ?? к.close),
            volume: Math.max(Number(к.v ?? к.volume), живой?.time === time ? живой.volume : 0),
          };
          последние.current[пара] = бар;
          const свеча = { time: бар.time, open: бар.open, high: бар.high, low: бар.low, close: бар.close };
          const столбик = { time: бар.time, value: бар.volume, color: бар.close >= бар.open ? "rgba(34,197,94,0.4)" : "rgba(244,63,94,0.4)" };
          серииСвечей.current[пара]?.update(свеча);
          серииСвечей.current[`${пара}#т`]?.update(свеча);
          серииОбъёма.current[пара]?.update(столбик);
          серииОбъёма.current[`${пара}#т`]?.update(столбик);
          слитьЦену(пара, бар.close);
        }
      } else if (/@depth\d+@/.test(тип)) {
        const пара = тип.split("@")[0];
        опубликоватьРынок(пара, { тип: "стакан", данные: сырые });
        const данные = какОбъект(сырые);
        const список = плотностиИзГлубины(данные.bids ?? данные.Bids, данные.asks ?? данные.Asks, 12);
        if (Array.isArray(данные.bids ?? данные.Bids)) {
          setПлотности((прошлый) => {
            const было = прошлый[пара];
            if (было && было.length === список.length && было.every((п, i) => п.цена === список[i].цена && п.объёмUsdt === список[i].объёмUsdt)) {
              return прошлый;
            }
            return { ...прошлый, [пара]: список };
          });
        }
      }
    } catch {
      /* служебные сообщения */
    }
  }, [применитьТик, слитьЦену, запроситьСчёт, запроситьБаланс, обновитьПослеСделки, режим, выложитьСетку]);

  const разобратьRef = useRef(разобратьПакет);
  разобратьRef.current = разобратьПакет;

  const символы = [...new Set([...рынок.map((м) => м.символ), ...(полный ? [полный] : [])])].filter(Boolean).join(",");
  const каналыТф = [...new Set([...рынок.map((м) => м.символ), ...(полный ? [полный] : [])])]
    .filter(Boolean)
    .map((с) => `${с}@kline_${тф[с] ?? "1m"}`)
    .join(",");

  useEffect(() => {
    if (!символы) return;
    const список = символы.split(",");
    // trade + kline + depth20: легче, чем ticker+depth100 — меньше обрывов WS 1006.
    const каналы = [
      ...список.map((с) => `${с}@trade`),
      ...каналыТф.split(",").filter(Boolean),
      // 50 ближайших уровней: плотности далеко от цены уровень не решают.
      ...список.map((с) => `${с}@depth50@500ms`),
    ];
    const поток = new EventSource(`/api/potok?режим=${режим}&каналы=${encodeURIComponent(каналы.join(","))}`);
    поток.onopen = () => setПоток(true);
    поток.onmessage = (событие) => разобратьRef.current(событие.data);
    поток.onerror = () => setПоток(false);
    return () => поток.close();
  }, [символы, каналыТф, режим]);

  useEffect(() => {
    let источник: EventSource | null = null;
    let listenKey = "";
    let продление: number | null = null;
    let переподключение: number | null = null;
    let жив = true;

    let неудач = 0;
    const повторить = (мс: number) => {
      if (!жив) return;
      if (переподключение) window.clearTimeout(переподключение);
      переподключение = window.setTimeout(() => {
        переподключение = null;
        void открытьСчёт();
      }, мс);
    };

    const открытьСчёт = async () => {
      if (!жив) return;
      try {
        const ответ = await fetch(`/api/balans?режим=${режим}`, { method: "POST" });
        const json = await ответ.json();
        if (!жив) return;
        if (!json.listenKey) {
          // Биржа на паузе или не выдала ключ — пробуем снова, иначе ордера перестанут обновляться до F5.
          неудач += 1;
          setСчётЖив(false);
          повторить(Math.min(60_000, 10_000 * неудач));
          return;
        }
        неудач = 0;
        listenKey = json.listenKey;
        источник?.close();
        источник = new EventSource(`/api/potok?режим=${режим}&listenKey=${encodeURIComponent(listenKey)}`);
        источник.onopen = () => {
          setПоток(true);
          setСчётЖив(true);
        };
        источник.onmessage = (событие) => разобратьRef.current(событие.data);
        источник.onerror = () => {
          setПоток(false);
          setСчётЖив(false);
          источник?.close();
          источник = null;
          повторить(8000);
        };
        if (продление) window.clearInterval(продление);
        продление = window.setInterval(() => {
          void fetch(`/api/balans?режим=${режим}`, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ listenKey }),
          })
            .then((ответ) => {
              if (ответ.ok || !жив || переподключение) return;
              повторить(8000);
            })
            .catch(() => undefined);
        }, 20 * 60 * 1000);
        // Первый REST-баланс один раз; дальше только ACCOUNT_UPDATE по WS.
        void загрузитьБаланс(режим);
      } catch (ошибка) {
        // Сервер перезапускается / нет сети — не авария: переподключимся сами.
        console.warn("[поток] счёт недоступен, повтор:", ошибка instanceof Error ? ошибка.message : ошибка);
        setСчётЖив(false);
        неудач += 1;
        повторить(Math.min(60_000, 4000 * неудач));
      }
    };

    void открытьСчёт();
    return () => {
      жив = false;
      if (продление) window.clearInterval(продление);
      if (переподключение) window.clearTimeout(переподключение);
      источник?.close();
    };
  }, [режим, загрузитьБаланс]);

  useEffect(() => {
    let жив = true;
    const снять = async () => {
      const старт = performance.now();
      try {
        const ответ = await fetch(`/api/ping?режим=${режим}`, { cache: "no-store" });
        const json = await ответ.json();
        if (!жив) return;
        const доСервера = Math.round(performance.now() - старт);
        const доБиржи = Number(json.пинг);
        setПинг(Number.isFinite(доБиржи) && доБиржи > 0 ? доБиржи : доСервера);
      } catch {
        if (жив) setПинг(null);
      }
    };
    void снять();
    const таймер = window.setInterval(() => void снять(), 5000);
    return () => {
      жив = false;
      window.clearInterval(таймер);
    };
  }, [режим]);

  const pnlИстории = сделки.reduce((сумма, с) => сумма + чистыйPnl(с), 0);
  const сСуток = Date.now() - 24 * 60 * 60 * 1000;
  const сделкиСуток = сделки.filter((с) => с.время >= сСуток);
  const pnlСуток = сделкиСуток.reduce((сумма, с) => сумма + чистыйPnl(с), 0);
  const pnlПоказать = итогPnl ? итогPnl.итого : историяГрузим && !сделки.length ? null : pnlИстории;
  const подсказкаСчёта = [
    ...(баланс.устарело ? [`⚠ ${баланс.устарело}`] : []),
    `Эквити ${форматЧисла(баланс.эквити)} = кошелёк ${баланс.кошелёк.toFixed(2)} + нереализовано ${форматPnl(баланс.нереализовано)}`,
    `В позициях (маржа) ${баланс.вДеле.toFixed(2)} · доступно ${баланс.доступно.toFixed(2)}`,
    итогPnl
      ? `PnL за всю историю${итогPnl.с ? ` с ${форматВремениЕкб(итогPnl.с)}` : ""}: ${форматPnl(итогPnl.итого)}` +
        ` (сделки ${форматPnl(итогPnl.реализовано)}, комиссии ${форматPnl(итогPnl.комиссии)}, фандинг ${форматPnl(итогPnl.фандинг)}; закрытий ${итогPnl.сделок})`
      : "PnL за 7 дней (итог за всю историю загружается)",
  ].join("\n");

  useEffect(() => {
    setАвтовходВкл(загрузитьАвтовход());
    return подписатьсяНаАвтовход(setАвтовходВкл);
  }, []);

  useEffect(() => {
    синхСлотовАвтовхода(позиции.filter((п) => п.колво).length);
  }, [позиции]);

  // Авто-лимитки монет без карточки в сетке: хотя бы по цене и исполнению.
  useEffect(() => {
    for (const символ of символыАвтоЛимиток()) {
      const м = рынок.find((х) => х.символ === символ);
      void следитьЗаЛимиткой({
        символ,
        цена: м?.цена ?? 0,
        естьПозиция: позиции.some((п) => п.символ === символ && п.колво),
      });
    }
  }, [рынок, позиции]);

  // Ручные лимитки на вход: развернулись у ордера / рынок ушёл — снимаем.
  useEffect(() => {
    if (!ордера.length) return;
    const цены: Record<string, number> = {};
    for (const м of рынок) if (м.цена > 0) цены[м.символ] = м.цена;
    void следитьЗаРучнымиЛимитками(
      режим,
      ордера,
      цены,
      позиции.filter((п) => п.колво).map((п) => п.символ)
    );
  }, [рынок, ордера, позиции, режим]);

  const переключитьАвтовход = useCallback(() => {
    const след = !загрузитьАвтовход();
    задатьАвтовход(след);
    setАвтовходВкл(след);
  }, []);

  const переключитьИзбранное = useCallback((символ: string) => {
    setИзбранные((прошлые) => {
      const есть = прошлые.includes(символ);
      const след = есть ? прошлые.filter((с) => с !== символ) : [...прошлые, символ].slice(0, 40);
      писатьИзбранные(след);
      return след;
    });
  }, []);

  const найтиМонету = useCallback(
    (символ: string): Монета | null => {
      const изРынка = рынок.find((м) => м.символ === символ);
      if (изРынка) return изРынка;
      if (внеТопа?.символ === символ) return внеТопа;
      const изКаталога = каталог.find((м) => м.символ === символ);
      if (изКаталога) return монетаИзКаталога(изКаталога);
      if (/^[A-Z0-9]{2,15}-USDT$/.test(символ)) {
        return { символ, цена: 0, изменение24ч: 0, оборотUsdt: 0, волатильность: 0, сделки24ч: 0, корреляцияBtc: 0 };
      }
      return null;
    },
    [рынок, каталог, внеТопа]
  );

  const открытьМонету = useCallback(
    (символ: string) => {
      const монета = найтиМонету(символ);
      if (!монета) return;
      setТф((прошлый) => (прошлый[символ] ? прошлый : { ...прошлый, [символ]: "1m" }));
      setСтартГрафика(null);
      if (!рынок.some((м) => м.символ === символ)) setВнеТопа(монета);
      else setВнеТопа(null);
      setПолный(символ);
    },
    [найтиМонету, рынок]
  );

  const монетаТерминала = полный ? найтиМонету(полный) : null;

  // Один массив на символ, пока ордера не менялись: эффекты карточек и терминала не перезапускаются на каждом тике.
  const ордераПоСимволу = useMemo(() => {
    const карта = new Map<string, ОрдерТерминала[]>();
    for (const о of безСнятых(ордера)) карта.set(о.символ, [...(карта.get(о.символ) ?? []), о]);
    return карта;
  }, [ордера]);
  const позицииПоСимволу = useMemo(() => {
    const карта = new Map<string, ПозицияТерминала[]>();
    for (const п of позиции) карта.set(п.символ, [...(карта.get(п.символ) ?? []), п]);
    return карта;
  }, [позиции]);

  return (
    <main className="страница">
      <header className="шапка-экрана">
        <div className="шапка-лого">
          <span className="шапка-поток" data-on={поток ? "true" : "false"} title={поток ? "поток данных онлайн" : "поток данных переподключается"} />
          <span className="шапка-бренд">BINGX</span>
          <span
            className={`пинг числа ${пинг == null ? "" : пинг < 180 ? "пинг-ок" : пинг < 400 ? "пинг-средне" : "пинг-плохо"}`}
            title="задержка сети до BingX"
          >
            <span className="пинг-точка" />
            {пинг == null ? "—" : `${пинг} мс`}
          </span>
        </div>

        <div className="шапка-кнопки">
          <ИзбранныеПанель
            избранные={избранные}
            каталог={каталог}
            рынок={рынок}
            onПереключить={переключитьИзбранное}
            onОткрыть={(символ) => {
              void войтиГоризонтально();
              открытьМонету(символ);
            }}
          />
          {режим === "demo" ? (
            <ДемоКошелёк
              кошелёк={баланс.кошелёк}
              итог={итогPnl}
              onИзменён={() => {
                сделкиЕстьRef.current = false;
                setСделки([]);
                обновитьПослеСделки("demo");
              }}
            />
          ) : null}
          <button type="button" className="терминал-кнопка шапка-авто" onClick={() => setБектестОткрыт(true)}>
            Бектест
          </button>
          <История сделки={сделки} грузим={историяГрузим} ошибка={историяОшибка} />
          <button
            type="button"
            className="терминал-кнопка шапка-авто"
            data-on={автовходВкл ? "true" : "false"}
            title={
              автовходВкл
                ? `Автовход Digash: ${(АВТО_ДОЛЯ_БАЛАНСА * 100).toFixed(0)}% баланса ×${АВТО_ПЛЕЧО}, макс ${АВТО_МАКС_ПОЗИЦИЙ} поз`
                : "Автовход выключен"
            }
            onClick={переключитьАвтовход}
          >
            {автовходВкл ? "авто" : "ручн"}
          </button>
        </div>

        <div className="шапка-счёт числа" title={подсказкаСчёта}>
          <span className="шапка-стат">
            <em>Баланс{баланс.устарело ? <i className="text-amber-400"> ⏸</i> : null}</em>
            <b>{форматЧисла(баланс.эквити)}</b>
          </span>
          <span className="шапка-стат">
            <em>Нереал</em>
            <b className={баланс.нереализовано > 0 ? "text-emerald-400" : баланс.нереализовано < 0 ? "text-rose-400" : ""}>
              {форматPnl(баланс.нереализовано)}
            </b>
          </span>
          <span className="шапка-стат">
            <em>PnL всё</em>
            <b className={pnlПоказать == null ? "" : pnlПоказать > 0 ? "text-emerald-400" : pnlПоказать < 0 ? "text-rose-400" : ""}>
              {pnlПоказать == null ? "—" : форматPnl(pnlПоказать)}
            </b>
          </span>
          <span className="шапка-стат" title={`Закрытые сделки за 24 часа: ${сделкиСуток.length} шт. Комиссия уже внутри.`}>
            <em>24ч</em>
            <b className={историяГрузим && !сделки.length ? "" : pnlСуток > 0 ? "text-emerald-400" : pnlСуток < 0 ? "text-rose-400" : ""}>
              {историяГрузим && !сделки.length ? "—" : форматPnl(pnlСуток)}
            </b>
          </span>
        </div>

        <div className="шапка-режим">
          <span data-on={режим === "demo" ? "true" : "false"}>Demo</span>
          <button
            className={`тумблер ${режим === "live" ? "тумблер-он" : ""}`}
            aria-label={режим === "live" ? "режим: реальный счёт" : "режим: демо-счёт"}
            onClick={() => setРежим(режим === "demo" ? "live" : "demo")}
          >
            <span className="тумблер-ручка" />
          </button>
          <span data-on={режим === "live" ? "true" : "false"}>Real</span>
        </div>
      </header>

      <section className="сетка">
        {рынок.map((монета) => (
          <Карточка
            key={монета.символ}
            монета={монета}
            режим={режим}
            таймфрейм={тф[монета.символ] ?? "1m"}
            позиция={позицииПоСимволу.get(монета.символ)?.[0] ?? null}
            ордера={ордераПоСимволу.get(монета.символ) ?? НЕТ_ОРДЕРОВ}
            плотности={плотности[монета.символ] ?? []}
            избранная={избранные.includes(монета.символ)}
            доступноUsdt={баланс.доступно}
            открытыхПозиций={позиции.filter((п) => п.колво).length}
            onТаймфрейм={(значение) => setТф((прошлый) => ({ ...прошлый, [монета.символ]: значение }))}
            onСерия={запомнитьСерию}
            onИзбранное={() => переключитьИзбранное(монета.символ)}
            onПолный={() => {
              void войтиГоризонтально();
              const свечи = серииСвечей.current[монета.символ]?.data() ?? [];
              const объём = серииОбъёма.current[монета.символ]?.data() ?? [];
              setСтартГрафика({
                символ: монета.символ,
                свечи: свечи.map((бар) => ({ time: Number(бар.time), open: бар.open, high: бар.high, low: бар.low, close: бар.close })),
                объём: объём.map((бар) => ({ time: Number(бар.time), value: бар.value, color: "color" in бар ? String(бар.color ?? "") : "" })),
              });
              setПолный(монета.символ);
            }}
          />
        ))}
      </section>
      {бектестОткрыт ? <Бектест каталог={каталог} onЗакрыть={() => setБектестОткрыт(false)} /> : null}
      {полный && монетаТерминала ? (
        <Терминал
          монета={монетаТерминала}
          режим={режим}
          таймфрейм={тф[полный] ?? "1m"}
          onТаймфрейм={(значение) => setТф((прошлый) => ({ ...прошлый, [полный]: значение }))}
          onСерия={запомнитьСерию}
          onЗакрыть={() => {
            void выйтиИзГоризонта();
            setПолный(null);
          }}
          событиеСчёта={событиеСчёта}
          счётПозиции={позицииПоСимволу.get(полный) ?? НЕТ_ПОЗИЦИЙ}
          счётОрдера={ордераПоСимволу.get(полный) ?? НЕТ_ОРДЕРОВ}
          onСчётМонеты={принятьСчётМонеты}
          стартСвечи={стартГрафика?.символ === полный ? стартГрафика.свечи : []}
          стартОбъём={стартГрафика?.символ === полный ? стартГрафика.объём : []}
          плотности={плотности[полный] ?? []}
          доступноUsdt={баланс.доступно}
        />
      ) : null}
    </main>
  );
}
