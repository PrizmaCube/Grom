"use client";

import { useEffect, useRef, type RefObject } from "react";
import { круглаяЦена } from "@/библиотека/круглые";
import { КРАТНОСТЬ_ПЛОТНОСТИ } from "@/библиотека/стакан";
import { подписатьсяНаРынок } from "./шина-рынка";

export type РаскладкаСтакана = "справа" | "слева" | "снизу" | "сверху" | "скрыт";

/** Линия с графика, которую повторяем на стакане. */
export type ЛинияСтакана = { цена: number; цвет: string; подпись: string; пунктир?: boolean; толщина?: number };

type Уровень = [цена: number, объём: number];
type Сделка = { t: number; цена: number; usdt: number; продажа: boolean };

/** Пузырьки ленты за столько последних секунд. */
const ЛЕНТА_СЕКУНД = 90;
/** Кластеры — объём сделок по цене за столько минут. */
const КЛАСТЕРЫ_МИНУТ = 30;
/** Плотностей подписываем с каждой стороны. */
/** Высота строки собственной шкалы (раскладка сверху/снизу), px. */
const СТРОКА_PX = 15;
const ГРАФИК_ОТСТУП_СНИЗУ = 28;
/** Две строки: колонки, затем скорость ленты и накопленный дисбаланс. */
const ШАПКА_PX = 34;
const СТРОКА_ШАПКИ = 16;
/** Окно датчика скорости ленты. */
const ОКНО_СКОРОСТИ_МС = 5_000;
const КЛЮЧ_КОЛОНОК = "стакан-колонки";

function сокращ(usdt: number): string {
  if (usdt >= 1e6) return `${(usdt / 1e6).toFixed(usdt >= 1e7 ? 0 : 1)}M`;
  if (usdt >= 1e3) return `${(usdt / 1e3).toFixed(usdt >= 1e4 ? 0 : 1)}K`;
  return usdt.toFixed(0);
}

function форматЦены(цена: number): string {
  const знаков = Math.max(2, Math.min(10, 4 - Math.floor(Math.log10(Math.abs(цена) || 1))));
  return цена.toFixed(знаков);
}

function уровни(сырые: unknown): Уровень[] {
  if (!Array.isArray(сырые)) return [];
  const итог: Уровень[] = [];
  for (const у of сырые) {
    const ц = Number(Array.isArray(у) ? у[0] : (у as { price?: unknown }).price);
    const о = Number(Array.isArray(у) ? у[1] : (у as { qty?: unknown }).qty);
    if (ц > 0 && о > 0) итог.push([ц, о]);
  }
  return итог;
}

/**
 * Стакан на 100 уровней + лента кружками + кластеры объёма по цене.
 * Сбоку от графика строки стоят на ценах его шкалы (двигаются вместе с графиком);
 * сверху/снизу — своя шкала, которая держит текущую цену по центру.
 */
export function СтаканТерминала({
  символ,
  раскладка,
  шкалаRef,
  курсорRef,
  кадрRef,
  размер,
  линииRef,
  onЦена,
  onКурсор,
}: {
  символ: string;
  раскладка: РаскладкаСтакана;
  /** Цена → y на графике; null, если графика нет. */
  шкалаRef: RefObject<((цена: number) => number | null) | null>;
  /** Цена горизонтали крестика на графике. */
  курсорRef: RefObject<number | null>;
  /** Стакан подставляет сюда перерисовку, чтобы линия шла за курсором сразу. */
  кадрRef: RefObject<(() => void) | null>;
  /** Ширина (сбоку) или высота (сверху/снизу), px. */
  размер: number;
  /** Уровни, наклонки, плотности и ордера с графика — рисуем на тех же ценах. */
  линииRef: RefObject<() => ЛинияСтакана[]>;
  /** Клик по строке стакана — как клик по графику (лимитка → TP → SL; Shift — SL, Ctrl — TP). */
  onЦена: (цена: number, кнопки: { shift: boolean; ctrl: boolean }) => void;
  /** Цена под курсором на стакане (сбоку) — график рисует ту же горизонталь; null — ушли. */
  onКурсор?: (цена: number | null) => void;
}) {
  const корень = useRef<HTMLDivElement>(null);
  const холст = useRef<HTMLCanvasElement>(null);
  const книга = useRef<{ bids: Уровень[]; asks: Уровень[]; t: number }>({ bids: [], asks: [], t: 0 });
  const сделки = useRef<Сделка[]>([]);
  /** Покупки и продажи агрессоров с момента включения стакана на этой монете. */
  const накопление = useRef({ t0: Date.now(), покупки: 0, продажи: 0 });
  const центр = useRef(0);
  const раскладкаRef = useRef(раскладка);
  раскладкаRef.current = раскладка;
  const onЦенаRef = useRef(onЦена);
  onЦенаRef.current = onЦена;
  const onКурсорRef = useRef(onКурсор);
  onКурсорRef.current = onКурсор;

  useEffect(() => {
    книга.current = { bids: [], asks: [], t: 0 };
    сделки.current = [];
    накопление.current = { t0: Date.now(), покупки: 0, продажи: 0 };
    центр.current = 0;
    return подписатьсяНаРынок(символ, (пакет) => {
      try {
        if (пакет.тип === "стакан") {
          const д = (Array.isArray(пакет.данные) ? пакет.данные[0] : пакет.данные) as Record<string, unknown> | undefined;
          if (!д) return;
          книга.current = {
            bids: уровни(д.bids ?? д.Bids).sort((а, б) => б[0] - а[0]),
            asks: уровни(д.asks ?? д.Asks).sort((а, б) => а[0] - б[0]),
            t: Date.now(),
          };
        } else {
          const список = Array.isArray(пакет.данные) ? пакет.данные : [пакет.данные];
          for (const э of список) {
            const с = э as Record<string, unknown>;
            const цена = Number(с.p);
            const колво = Number(с.q ?? 0);
            if (!(цена > 0) || !(колво > 0)) continue;
            const продажа = с.m === true || с.m === "true";
            const usdt = цена * колво;
            сделки.current.push({ t: Number(с.T ?? Date.now()), цена, usdt, продажа });
            if (продажа) накопление.current.продажи += usdt;
            else накопление.current.покупки += usdt;
          }
          const граница = Date.now() - КЛАСТЕРЫ_МИНУТ * 60_000;
          if (сделки.current.length > 4000 || (сделки.current[0]?.t ?? Infinity) < граница) {
            сделки.current = сделки.current.filter((с) => с.t >= граница).slice(-4000);
          }
        }
      } catch {
        /* битый пакет */
      }
    });
  }, [символ]);

  useEffect(() => {
    const узел = корень.current;
    const canvas = холст.current;
    if (!узел || !canvas) return;
    let ширина = 0;
    let высота = 0;
    const размер = () => {
      const r = узел.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      ширина = Math.max(1, Math.floor(r.width));
      высота = Math.max(1, Math.floor(r.height));
      canvas.width = ширина * dpr;
      canvas.height = высота * dpr;
      canvas.style.width = `${ширина}px`;
      canvas.style.height = `${высота}px`;
      canvas.getContext("2d")?.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    размер();
    const наблюдатель = new ResizeObserver(размер);
    наблюдатель.observe(узел);
    /** Колесо на своей шкале листает стакан; автоцентр молчит, пока листаем. */
    let ручнойДо = 0;
    let шагСтрокиКадра = 0;
    let ценаПоY: ((yy: number) => number) | null = null;
    let мышьY: number | null = null;
    /** Ширины колонок кластеров и стакана, px (0 — по умолчанию); границы — x в текущем кадре. */
    let колонки = { кластеры: 0, стакан: 0 };
    try {
      const з = JSON.parse(window.localStorage.getItem(КЛЮЧ_КОЛОНОК) ?? "null") as { кластеры?: number; стакан?: number } | null;
      колонки = { кластеры: Number(з?.кластеры) || 0, стакан: Number(з?.стакан) || 0 };
    } catch {
      /* битый ключ */
    }
    let границы = { кластеры: 0, стакан: 0 };
    let тянем: "кластеры" | "стакан" | null = null;
    let тянулиВ = 0;
    const граньПод = (x: number) =>
      Math.abs(x - границы.кластеры) <= 8 ? "кластеры" : Math.abs(x - границы.стакан) <= 8 ? "стакан" : null;
    const вниз = (e: PointerEvent) => {
      const грань = граньПод(e.clientX - узел.getBoundingClientRect().left);
      if (!грань || e.button !== 0) return;
      e.preventDefault();
      тянем = грань;
      узел.setPointerCapture(e.pointerId);
    };
    const вверх = () => {
      if (!тянем) return;
      тянем = null;
      тянулиВ = Date.now();
      window.localStorage.setItem(КЛЮЧ_КОЛОНОК, JSON.stringify(колонки));
    };
    const перецентровать = () => {
      центр.current = 0;
      ручнойДо = 0;
    };
    const колесо = (e: WheelEvent) => {
      if (!шагСтрокиКадра || !центр.current) return;
      e.preventDefault();
      центр.current += (e.deltaY > 0 ? -3 : 3) * шагСтрокиКадра;
      ручнойДо = Date.now() + 15_000;
    };
    const ход = (e: PointerEvent) => {
      const r = узел.getBoundingClientRect();
      const x = e.clientX - r.left;
      мышьY = e.clientY - r.top;
      if (тянем === "кластеры") колонки.кластеры = Math.round(Math.max(32, Math.min(x, ширина - 112)));
      else if (тянем === "стакан") колонки.стакан = Math.round(Math.max(72, Math.min(ширина - x, ширина - 112)));
      узел.style.cursor = тянем || граньПод(x) ? "col-resize" : "";
      // Сбоку шкала общая с графиком: горизонталь курсора тянем и на график.
      const сбоку = раскладкаRef.current === "справа" || раскладкаRef.current === "слева";
      if (сбоку && !тянем && ценаПоY && мышьY > ШАПКА_PX) {
        const цена = ценаПоY(мышьY);
        onКурсорRef.current?.(цена > 0 ? цена : null);
      } else if (сбоку) {
        onКурсорRef.current?.(null);
      }
    };
    const ушли = () => {
      мышьY = null;
      onКурсорRef.current?.(null);
    };
    const клик = (e: MouseEvent) => {
      if (e.detail > 1 || !ценаПоY || Date.now() - тянулиВ < 400) return;
      if (граньПод(e.clientX - узел.getBoundingClientRect().left)) return;
      const yy = e.clientY - узел.getBoundingClientRect().top;
      if (yy < ШАПКА_PX) return;
      const цена = ценаПоY(yy);
      if (цена > 0) onЦенаRef.current(цена, { shift: e.shiftKey, ctrl: e.ctrlKey || e.metaKey });
    };
    узел.addEventListener("dblclick", перецентровать);
    узел.addEventListener("wheel", колесо, { passive: false });
    узел.addEventListener("pointermove", ход);
    узел.addEventListener("pointerleave", ушли);
    узел.addEventListener("click", клик);
    узел.addEventListener("pointerdown", вниз);
    узел.addEventListener("pointerup", вверх);
    узел.addEventListener("pointercancel", вверх);

    const рисовать = () => {
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.clearRect(0, 0, ширина, высота);
      const { bids, asks } = книга.current;
      if (!bids.length && !asks.length) {
        ctx.fillStyle = "#5b6b7c";
        ctx.font = "12px ui-sans-serif, system-ui";
        ctx.fillText("стакан загружается…", 12, 20);
        return;
      }
      const лучшийB = bids[0]?.[0] ?? asks[0][0];
      const лучшийA = asks[0]?.[0] ?? лучшийB;
      const mid = (лучшийB + лучшийA) / 2;
      const все = [...bids, ...asks];
      let шаг = Infinity;
      for (const м of [bids, asks]) {
        for (let i = 1; i < Math.min(м.length, 30); i += 1) {
          const д = Math.abs(м[i][0] - м[i - 1][0]);
          if (д > 0 && д < шаг) шаг = д;
        }
      }
      if (!Number.isFinite(шаг)) шаг = mid * 0.0001;

      const сбоку = раскладкаRef.current === "справа" || раскладкаRef.current === "слева";
      const шкала = сбоку ? шкалаRef.current : null;
      const низ = сбоку ? высота - ГРАФИК_ОТСТУП_СНИЗУ : высота;
      let y: (цена: number) => number | null;
      let ценаСтроки: ((yy: number) => number) | null = null;
      let строка: number;
      if (шкала) {
        y = шкала;
        const y0 = шкала(mid);
        const y1 = шкала(mid + шаг);
        строка = y0 != null && y1 != null ? Math.abs(y1 - y0) : 1;
        шагСтрокиКадра = 0;
        // Шкала графика линейная: цену под курсором восстанавливаем по двум точкам.
        ценаПоY = y0 != null && y1 != null && y1 !== y0 ? (yy) => mid + ((yy - y0) / (y1 - y0)) * шаг : null;
      } else {
        строка = СТРОКА_PX;
        // Шаг строки — чтобы по ~25 ближайших уровней с каждой стороны влезли в высоту даже при широком спреде.
        const строк = Math.max(4, Math.floor(высота / строка));
        const дальB = bids[Math.min(bids.length - 1, 24)]?.[0] ?? mid;
        const дальA = asks[Math.min(asks.length - 1, 24)]?.[0] ?? mid;
        const охват = Math.max(mid - дальB, дальA - mid);
        const шагСтроки = Math.max(шаг, Math.ceil((2 * охват) / строк / шаг) * шаг);
        const запас = (строк / 2) * 0.6 * шагСтроки;
        if (!центр.current || (Date.now() > ручнойДо && Math.abs(mid - центр.current) > запас)) центр.current = mid;
        const ц0 = центр.current;
        шагСтрокиКадра = шагСтроки;
        y = (цена) => высота / 2 - ((цена - ц0) / шагСтроки) * строка;
        ценаСтроки = (yy) => ц0 + ((высота / 2 - Math.round(yy / строка) * строка) / строка) * шагСтроки;
        ценаПоY = ценаСтроки;
      }
      const ряд = Math.max(2, Math.round(строка));

      // Колонки: лента кружками | кластеры | стакан (объём · полоса · цена). Растут вместе с контейнером.
      const ширЦены = ценаСтроки ? 84 : 0;
      // Кластеры | лента | стакан. Границы тянут — столбики сужаются.
      const минК = 32;
      const минЛ = 40;
      const минС = 72 + ширЦены;
      let ширКластеров = Math.round(
        Math.min(ширина * 0.5, Math.max(минК, колонки.кластеры || Math.min(ширина * 0.2, Math.max(56, ширина * 0.18))))
      );
      let ширСтакана = Math.round(
        Math.min(ширина - ширКластеров - минЛ, Math.max(минС, колонки.стакан || Math.max(110, ширина * 0.32) + ширЦены))
      );
      if (ширКластеров + ширСтакана + минЛ > ширина) {
        const лишние = ширКластеров + ширСтакана + минЛ - ширина;
        const сумма = Math.max(1, ширКластеров + ширСтакана);
        ширКластеров = Math.max(минК, Math.round(ширКластеров - лишние * (ширКластеров / сумма)));
        ширСтакана = Math.max(минС, ширина - ширКластеров - минЛ);
      }
      const xКластеров = 0;
      const xЛенты = ширКластеров;
      const xСтакана = ширина - ширСтакана;
      const ширЛенты = xСтакана - xЛенты;
      границы = { кластеры: xЛенты, стакан: xСтакана };
      const правПолос = ширина - ширЦены;

      // Группируем уровни по строкам экрана: при мелком шаге цены на пиксель приходится несколько уровней.
      type Строка = { y: number; usdt: number; сторона: "bid" | "ask"; цена: number };
      const строки = new Map<string, Строка>();
      for (const [м, сторона] of [[bids, "bid"], [asks, "ask"]] as const) {
        for (const [ц, о] of м) {
          const yy = y(ц);
          if (yy == null || yy < -ряд || yy > низ + ряд) continue;
          const ключ = `${сторона}:${Math.round(yy / ряд)}`;
          const было = строки.get(ключ);
          if (было) {
            было.usdt += ц * о;
          } else {
            строки.set(ключ, { y: Math.round(yy / ряд) * ряд, usdt: ц * о, сторона, цена: ц });
          }
        }
      }
      const списокСтрок = [...строки.values()];
      const размеры = все.map(([ц, о]) => ц * о).sort((а, б) => а - б);
      const медиана = размеры[Math.floor(размеры.length / 2)] ?? 0;
      const максСтроки = Math.max(1, ...списокСтрок.map((с) => с.usdt));
      /** Плотности (крупнейшие со стороны) и сильнейшая на каждой стороне — её обводим жирнее. */
      const крупные = new Set<Строка>();
      const сильнейшие = new Set<Строка>();
      const топ = списокСтрок
        .filter((с) => с.usdt >= медиана * КРАТНОСТЬ_ПЛОТНОСТИ)
        .sort((а, б) => б.usdt - а.usdt)
        .slice(0, 2);
      топ.forEach((с) => крупные.add(с));
      if (топ[0]) сильнейшие.add(топ[0]);

      ctx.save();
      ctx.beginPath();
      ctx.rect(0, ШАПКА_PX, ширина, низ - ШАПКА_PX);
      ctx.clip();

      // Фон колонок.
      ctx.fillStyle = "rgba(255,255,255,0.015)";
      ctx.fillRect(xКластеров, 0, ширКластеров, низ);
      ctx.strokeStyle = "rgba(255,255,255,0.06)";
      ctx.beginPath();
      ctx.moveTo(xЛенты + 0.5, 0);
      ctx.lineTo(xЛенты + 0.5, низ);
      ctx.moveTo(xСтакана + 0.5, 0);
      ctx.lineTo(xСтакана + 0.5, низ);
      if (ширЦены) {
        ctx.moveTo(правПолос + 0.5, 0);
        ctx.lineTo(правПолос + 0.5, низ);
      }
      ctx.stroke();
      // Ручки сужения колонок.
      const ручка = (x: number) => {
        ctx.fillStyle = "rgba(192,132,252,0.35)";
        ctx.fillRect(x - 1, ШАПКА_PX + 8, 3, Math.max(12, низ - ШАПКА_PX - 16));
        ctx.fillStyle = "rgba(226,232,240,0.45)";
        ctx.fillRect(x - 1, высота / 2 - 10, 3, 20);
      };
      ручка(xЛенты);
      ручка(xСтакана);

      // Колонка цены (своя шкала): подложка стороны и цена строки.
      ctx.font = `${Math.min(11, Math.max(9, ряд - 3))}px ui-monospace, SFMono-Regular, monospace`;
      ctx.textBaseline = "middle";
      if (ценаСтроки) {
        ctx.fillStyle = "rgba(255,255,255,0.02)";
        ctx.fillRect(правПолос, ШАПКА_PX, ширЦены, низ - ШАПКА_PX);
      }

      // Стакан: полоса прижата к цене, длина по объёму (корень — чтобы мелочь не пропадала).
      const местоПолос = правПолос - xСтакана - 44;
      for (const с of списокСтрок) {
        const доля = Math.sqrt(с.usdt / максСтроки);
        const w = Math.max(2, доля * местоПолос);
        const крупная = крупные.has(с);
        const сильнейшая = сильнейшие.has(с);
        const h = Math.max(1, ряд - 1);
        const x = правПолос - w;
        ctx.fillStyle =
          с.сторона === "bid"
            ? крупная ? "rgba(34,197,94,0.8)" : "rgba(34,197,94,0.3)"
            : крупная ? "rgba(244,63,94,0.8)" : "rgba(244,63,94,0.3)";
        ctx.fillRect(x, с.y - h / 2, w, h);
        const круглая = крупная ? круглаяЦена(с.цена) : null;
        if (крупная) {
          // Сильные плотности — фиолетовая обводка; на круглом числе Digashka — золотая.
          ctx.strokeStyle = круглая === "фигура" ? "#fbbf24" : круглая === "половина" ? "#fcd34d" : сильнейшая ? "#c084fc" : "rgba(168,85,247,0.85)";
          ctx.lineWidth = сильнейшая || круглая === "фигура" ? 2 : 1.25;
          const отступ = ctx.lineWidth / 2;
          ctx.strokeRect(x + отступ, с.y - h / 2 + отступ, Math.max(1, w - ctx.lineWidth), Math.max(1, h - ctx.lineWidth));
          if (h < 4) {
            ctx.fillStyle = круглая ? "#fbbf24" : "#a855f7";
            ctx.fillRect(xСтакана + 2, с.y - 2, 3, 4);
          }
        }
        if (крупная || ряд >= 11) {
          ctx.fillStyle = сильнейшая ? "#f3e8ff" : крупная ? "#d8b4fe" : "rgba(226,232,240,0.7)";
          ctx.textAlign = "left";
          ctx.font = `${сильнейшая ? "bold " : ""}${Math.min(11, Math.max(9, ряд - 3))}px ui-monospace, SFMono-Regular, monospace`;
          ctx.fillText(`${круглая === "фигура" ? "● " : круглая === "половина" ? "◦ " : ""}${сокращ(с.usdt)}`, xСтакана + 8, с.y);
        }
        if (ценаСтроки && ряд >= 11) {
          ctx.font = `${Math.min(11, Math.max(9, ряд - 3))}px ui-monospace, SFMono-Regular, monospace`;
          ctx.fillStyle = с.сторона === "bid" ? "rgba(134,239,172,0.85)" : "rgba(253,164,175,0.85)";
          ctx.textAlign = "right";
          ctx.fillText(форматЦены(ценаСтроки(с.y)), ширина - 6, с.y);
        }
      }
      ctx.font = `${Math.min(11, Math.max(9, ряд - 3))}px ui-monospace, SFMono-Regular, monospace`;

      // Спред и текущая цена.
      const yB = y(лучшийB);
      const yA = y(лучшийA);
      if (yB != null && yA != null) {
        ctx.fillStyle = "rgba(251,191,36,0.08)";
        ctx.fillRect(0, Math.min(yA, yB), ширина, Math.abs(yB - yA));
      }
      const сейчас = Date.now();
      const последняя = сделки.current.at(-1);
      const yЦ = y(последняя?.цена ?? mid);
      if (yЦ != null) {
        ctx.strokeStyle = "rgba(251,191,36,0.6)";
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(0, Math.round(yЦ) + 0.5);
        ctx.lineTo(ширина, Math.round(yЦ) + 0.5);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // Кластеры: объём сделок по строкам цены за КЛАСТЕРЫ_МИНУТ; зелёное — покупки, красное — продажи.
      const кластеры = new Map<number, { y: number; купили: number; продали: number }>();
      for (const с of сделки.current) {
        const yy = y(с.цена);
        if (yy == null || yy < -ряд || yy > низ + ряд) continue;
        const k = Math.round(yy / ряд);
        const к = кластеры.get(k) ?? { y: k * ряд, купили: 0, продали: 0 };
        if (с.продажа) к.продали += с.usdt;
        else к.купили += с.usdt;
        кластеры.set(k, к);
      }
      const максКластера = Math.max(1, ...[...кластеры.values()].map((к) => к.купили + к.продали));
      const крупныйКластер = [...кластеры.values()].sort((а, б) => б.купили + б.продали - (а.купили + а.продали))[0];
      for (const к of кластеры.values()) {
        const всего = к.купили + к.продали;
        const w = Math.max(1, (всего / максКластера) * (ширКластеров - 4));
        const wК = w * (к.купили / всего);
        const h = Math.max(1, ряд - 1);
        ctx.fillStyle = "rgba(34,197,94,0.55)";
        ctx.fillRect(xКластеров + 2, к.y - h / 2, wК, h);
        ctx.fillStyle = "rgba(244,63,94,0.55)";
        ctx.fillRect(xКластеров + 2 + wК, к.y - h / 2, w - wК, h);
        if (к === крупныйКластер || (ряд >= 11 && всего >= максКластера * 0.25)) {
          ctx.fillStyle = к === крупныйКластер ? "#fde68a" : "rgba(226,232,240,0.7)";
          ctx.textAlign = "right";
          ctx.fillText(сокращ(всего), xЛенты - 3, к.y);
        }
      }

      // Лента: кружки по времени (новые справа), размер — по объёму сделки.
      const свежие = сделки.current.filter((с) => с.t >= сейчас - ЛЕНТА_СЕКУНД * 1000);
      const максСделки = Math.max(1, ...свежие.map((с) => с.usdt));
      for (const с of свежие) {
        const yy = y(с.цена);
        if (yy == null) continue;
        const x = xСтакана - 6 - ((сейчас - с.t) / (ЛЕНТА_СЕКУНД * 1000)) * (ширЛенты - 12);
        const r = 1.5 + Math.sqrt(с.usdt / максСделки) * Math.min(16, ширЛенты / 8);
        ctx.beginPath();
        ctx.arc(x, yy, r, 0, Math.PI * 2);
        ctx.fillStyle = с.продажа ? "rgba(244,63,94,0.45)" : "rgba(34,197,94,0.45)";
        ctx.fill();
        ctx.strokeStyle = с.продажа ? "rgba(251,113,133,0.9)" : "rgba(74,222,128,0.9)";
        ctx.lineWidth = 1;
        ctx.stroke();
        if (r >= 9) {
          ctx.fillStyle = "#e2e8f0";
          ctx.textAlign = "center";
          ctx.fillText(сокращ(с.usdt), x, yy);
        }
      }

      // Те же линии, что на графике: уровни, наклонки (текущее значение), плотности, ордера.
      ctx.font = "bold 9px ui-sans-serif, system-ui";
      ctx.textBaseline = "middle";
      for (const л of линииRef.current?.() ?? []) {
        const yy = y(л.цена);
        if (yy == null || yy < ШАПКА_PX || yy > низ) continue;
        const yл = Math.round(yy) + 0.5;
        ctx.strokeStyle = л.цвет;
        ctx.lineWidth = л.толщина ?? 1;
        ctx.setLineDash(л.пунктир ? [5, 4] : []);
        ctx.beginPath();
        ctx.moveTo(0, yл);
        ctx.lineTo(ширина, yл);
        ctx.stroke();
        ctx.setLineDash([]);
        const w = ctx.measureText(л.подпись).width + 8;
        ctx.fillStyle = л.цвет;
        ctx.fillRect(xСтакана - w - 2, yл - 6, w, 12);
        ctx.fillStyle = "#0a1016";
        ctx.textAlign = "center";
        ctx.fillText(л.подпись, xСтакана - w / 2 - 2, yл);
      }

      const курсор = курсорRef.current;
      if (курсор != null && курсор > 0) {
        const yy = y(курсор);
        if (yy != null && yy >= ШАПКА_PX && yy <= низ) {
          const yл = Math.round(yy) + 0.5;
          ctx.setLineDash([4, 3]);
          ctx.strokeStyle = "rgba(226,232,240,0.9)";
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(0, yл);
          ctx.lineTo(ширина, yл);
          ctx.stroke();
          ctx.setLineDash([]);
          const подпись = форматЦены(курсор);
          ctx.font = "bold 10px ui-monospace, SFMono-Regular, monospace";
          const w = ctx.measureText(подпись).width + 8;
          ctx.fillStyle = "#e2e8f0";
          ctx.fillRect(ширина - w - 2, yл - 7, w, 14);
          ctx.fillStyle = "#0a1016";
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText(подпись, ширина - w / 2 - 2, yл);
        }
      }

      // Курсор: строка под мышью, её цена и объём стакана от лучшей цены до неё.
      if (мышьY != null && ценаПоY && мышьY > ШАПКА_PX && мышьY < низ) {
        const цена = ценаПоY(мышьY);
        const yy = y(цена) ?? мышьY;
        ctx.fillStyle = "rgba(255,255,255,0.07)";
        ctx.fillRect(0, yy - ряд / 2, ширина, ряд);
        const вверху = цена >= mid;
        const сумма = (вверху ? asks.filter(([ц]) => ц <= цена) : bids.filter(([ц]) => ц >= цена)).reduce((с, [ц, о]) => с + ц * о, 0);
        const доЦены = mid > 0 ? ((цена - mid) / mid) * 100 : 0;
        const текст = `${форматЦены(цена)} · ${доЦены >= 0 ? "+" : ""}${доЦены.toFixed(2)}% · до неё ${сокращ(сумма)}`;
        ctx.font = "10px ui-monospace, SFMono-Regular, monospace";
        const w = ctx.measureText(текст).width + 10;
        const x = Math.max(xЛенты + 2, xСтакана - w - 4);
        const yТ = Math.min(низ - 9, Math.max(ШАПКА_PX + 9, yy - ряд / 2 - 9));
        ctx.fillStyle = "rgba(15,23,32,0.95)";
        ctx.fillRect(x, yТ - 8, w, 16);
        ctx.strokeStyle = "rgba(148,163,184,0.35)";
        ctx.lineWidth = 1;
        ctx.strokeRect(x + 0.5, yТ - 7.5, w - 1, 15);
        ctx.fillStyle = "#e2e8f0";
        ctx.textAlign = "left";
        ctx.fillText(текст, x + 5, yТ);
      }
      ctx.restore();

      // Шапка: колонки сверху, снизу скорость ленты и накопленный дисбаланс.
      ctx.fillStyle = "#0d141b";
      ctx.fillRect(0, 0, ширина, ШАПКА_PX);
      ctx.strokeStyle = "rgba(255,255,255,0.06)";
      ctx.beginPath();
      ctx.moveTo(0, СТРОКА_ШАПКИ - 0.5);
      ctx.lineTo(ширина, СТРОКА_ШАПКИ - 0.5);
      ctx.moveTo(0, ШАПКА_PX - 0.5);
      ctx.lineTo(ширина, ШАПКА_PX - 0.5);
      ctx.stroke();
      ctx.font = "10px ui-sans-serif, system-ui";
      ctx.fillStyle = "rgba(139,154,171,0.85)";
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(`кластеры ${КЛАСТЕРЫ_МИНУТ}м`, 4, СТРОКА_ШАПКИ / 2);
      ctx.fillText(`лента ${ЛЕНТА_СЕКУНД}с`, xЛенты + 4, СТРОКА_ШАПКИ / 2);
      const спредPct = mid > 0 ? ((лучшийA - лучшийB) / mid) * 100 : 0;
      const устарел = сейчас - книга.current.t > 5_000;
      ctx.fillStyle = устарел ? "#f59e0b" : "rgba(139,154,171,0.85)";
      ctx.fillText(устарел ? "стакан устарел" : `стакан · спред ${спредPct.toFixed(2)}%`, xСтакана + 4, СТРОКА_ШАПКИ / 2);

      const н = накопление.current;
      const всего = н.покупки + н.продажи;
      const дельта = н.покупки - н.продажи;
      const доля = всего > 0 ? дельта / всего : 0;
      let объёмОкна = 0;
      for (let i = сделки.current.length - 1; i >= 0; i -= 1) {
        if (сейчас - сделки.current[i].t > ОКНО_СКОРОСТИ_МС) break;
        объёмОкна += сделки.current[i].usdt;
      }
      const скорость = объёмОкна / (ОКНО_СКОРОСТИ_МС / 1000);
      const секунд = Math.max(1, (сейчас - н.t0) / 1000);
      const средняя = всего / секунд;
      const быстро = секунд >= 10 && скорость > средняя * 2 && скорость > 0;
      const yДатчик = СТРОКА_ШАПКИ + (ШАПКА_PX - СТРОКА_ШАПКИ) / 2;
      ctx.font = "10px ui-monospace, SFMono-Regular, monospace";
      ctx.textAlign = "left";
      ctx.fillStyle = "rgba(139,154,171,0.7)";
      ctx.fillText("лента", 4, yДатчик);
      const подписьЛенты = ctx.measureText("лента ").width;
      ctx.fillStyle = быстро ? "#fde68a" : скорость > 0 ? "#e2e8f0" : "rgba(139,154,171,0.7)";
      ctx.fillText(`${сокращ(скорость)}/с`, 4 + подписьЛенты, yДатчик);

      const прошло = сейчас - н.t0;
      const меткаВремени = прошло < 60_000 ? `${Math.floor(прошло / 1000)}с` : прошло < 3_600_000 ? `${Math.floor(прошло / 60_000)}м` : `${Math.floor(прошло / 3_600_000)}ч`;
      const знак = дельта > 0 ? "+" : дельта < 0 ? "−" : "";
      const текстДоли = всего > 0 ? `${знак}${Math.abs(доля * 100).toFixed(0)}%` : "0%";
      const текстДельты = ` ${знак}${сокращ(Math.abs(дельта))}`;
      const подписьНакопл = `накопл ${меткаВремени} `;
      ctx.textAlign = "right";
      ctx.fillStyle = "rgba(139,154,171,0.7)";
      ctx.fillText(текстДельты, ширина - 4, yДатчик);
      const xДоли = ширина - 4 - ctx.measureText(текстДельты).width;
      ctx.fillStyle = дельта > 0 ? "#4ade80" : дельта < 0 ? "#fb7185" : "rgba(139,154,171,0.7)";
      ctx.fillText(текстДоли, xДоли, yДатчик);
      ctx.fillStyle = "rgba(139,154,171,0.7)";
      ctx.fillText(подписьНакопл, xДоли - ctx.measureText(текстДоли).width, yДатчик);
    };

    кадрRef.current = рисовать;
    const таймер = window.setInterval(рисовать, 100);
    рисовать();
    return () => {
      if (кадрRef.current === рисовать) кадрRef.current = null;
      window.clearInterval(таймер);
      наблюдатель.disconnect();
      узел.removeEventListener("dblclick", перецентровать);
      узел.removeEventListener("wheel", колесо);
      узел.removeEventListener("pointermove", ход);
      узел.removeEventListener("pointerleave", ушли);
      узел.removeEventListener("click", клик);
      узел.removeEventListener("pointerdown", вниз);
      узел.removeEventListener("pointerup", вверх);
      узел.removeEventListener("pointercancel", вверх);
    };
  }, [шкалаRef, линииRef, курсорRef, кадрRef]);

  return (
    <div
      ref={корень}
      className="терминал-стакан"
      style={раскладка === "справа" || раскладка === "слева" ? { width: размер } : { height: размер }}
      title="Кластеры слева · тяните фиолетовые ручки, чтобы сузить колонки · клик — лимитка/TP/SL (Shift — SL, Ctrl — TP) · колесо — листать · двойной клик — цена по центру"
    >
      <canvas ref={холст} />
    </div>
  );
}
