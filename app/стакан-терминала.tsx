"use client";

import { useEffect, useRef, type RefObject } from "react";
import { КРАТНОСТЬ_ПЛОТНОСТИ } from "@/библиотека/стакан";
import { подписатьсяНаРынок } from "./шина-рынка";

export type РаскладкаСтакана = "справа" | "слева" | "снизу" | "сверху" | "скрыт";

type Уровень = [цена: number, объём: number];
type Сделка = { t: number; цена: number; usdt: number; продажа: boolean };

/** Пузырьки ленты за столько последних секунд. */
const ЛЕНТА_СЕКУНД = 90;
/** Кластеры — объём сделок по цене за столько минут. */
const КЛАСТЕРЫ_МИНУТ = 30;
/** Плотностей подписываем с каждой стороны. */
const КРУПНЫХ_НА_СТОРОНУ = 3;
/** Высота строки собственной шкалы (раскладка сверху/снизу), px. */
const СТРОКА_PX = 15;
const ГРАФИК_ОТСТУП_СНИЗУ = 28;
const ШАПКА_PX = 18;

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
  размер,
}: {
  символ: string;
  раскладка: РаскладкаСтакана;
  /** Цена → y на графике; null, если графика нет. */
  шкалаRef: RefObject<((цена: number) => number | null) | null>;
  /** Ширина (сбоку) или высота (сверху/снизу), px. */
  размер: number;
}) {
  const корень = useRef<HTMLDivElement>(null);
  const холст = useRef<HTMLCanvasElement>(null);
  const книга = useRef<{ bids: Уровень[]; asks: Уровень[]; t: number }>({ bids: [], asks: [], t: 0 });
  const сделки = useRef<Сделка[]>([]);
  const центр = useRef(0);
  const раскладкаRef = useRef(раскладка);
  раскладкаRef.current = раскладка;

  useEffect(() => {
    книга.current = { bids: [], asks: [], t: 0 };
    сделки.current = [];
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
            сделки.current.push({ t: Number(с.T ?? Date.now()), цена, usdt: цена * колво, продажа: с.m === true || с.m === "true" });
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
    const перецентровать = () => {
      центр.current = 0;
    };
    узел.addEventListener("dblclick", перецентровать);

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
      } else {
        строка = СТРОКА_PX;
        // Шаг строки — чтобы по ~25 ближайших уровней с каждой стороны влезли в высоту даже при широком спреде.
        const строк = Math.max(4, Math.floor(высота / строка));
        const дальB = bids[Math.min(bids.length - 1, 24)]?.[0] ?? mid;
        const дальA = asks[Math.min(asks.length - 1, 24)]?.[0] ?? mid;
        const охват = Math.max(mid - дальB, дальA - mid);
        const шагСтроки = Math.max(шаг, Math.ceil((2 * охват) / строк / шаг) * шаг);
        const запас = (строк / 2) * 0.6 * шагСтроки;
        if (!центр.current || Math.abs(mid - центр.current) > запас) центр.current = mid;
        const ц0 = центр.current;
        y = (цена) => высота / 2 - ((цена - ц0) / шагСтроки) * строка;
        ценаСтроки = (yy) => ц0 + ((высота / 2 - yy) / строка) * шагСтроки;
      }
      const ряд = Math.max(2, Math.round(строка));

      // Колонки: лента кружками | кластеры | стакан (объём · полоса · цена). Растут вместе с контейнером.
      const ширЦены = ценаСтроки ? 84 : 0;
      const ширСтакана = Math.min(ширина * 0.5, Math.max(130, ширина * 0.34)) + ширЦены;
      const ширКластеров = Math.min(ширина * 0.25, Math.max(56, ширина * 0.2));
      const xСтакана = ширина - ширСтакана;
      const xКластеров = xСтакана - ширКластеров;
      const ширЛенты = xКластеров;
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
      for (const сторона of ["bid", "ask"] as const) {
        const топ = списокСтрок
          .filter((с) => с.сторона === сторона && с.usdt >= медиана * КРАТНОСТЬ_ПЛОТНОСТИ)
          .sort((а, б) => б.usdt - а.usdt)
          .slice(0, КРУПНЫХ_НА_СТОРОНУ);
        топ.forEach((с) => крупные.add(с));
        if (топ[0]) сильнейшие.add(топ[0]);
      }

      ctx.save();
      ctx.beginPath();
      ctx.rect(0, ШАПКА_PX, ширина, низ - ШАПКА_PX);
      ctx.clip();

      // Фон колонок.
      ctx.fillStyle = "rgba(255,255,255,0.015)";
      ctx.fillRect(xКластеров, 0, ширКластеров, низ);
      ctx.strokeStyle = "rgba(255,255,255,0.06)";
      ctx.beginPath();
      ctx.moveTo(xКластеров + 0.5, 0);
      ctx.lineTo(xКластеров + 0.5, низ);
      ctx.moveTo(xСтакана + 0.5, 0);
      ctx.lineTo(xСтакана + 0.5, низ);
      if (ширЦены) {
        ctx.moveTo(правПолос + 0.5, 0);
        ctx.lineTo(правПолос + 0.5, низ);
      }
      ctx.stroke();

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
        if (крупная) {
          // Сильные плотности — фиолетовая обводка, как плашки плотностей на графике.
          ctx.strokeStyle = сильнейшая ? "#c084fc" : "rgba(168,85,247,0.85)";
          ctx.lineWidth = сильнейшая ? 2 : 1.25;
          const отступ = ctx.lineWidth / 2;
          ctx.strokeRect(x + отступ, с.y - h / 2 + отступ, Math.max(1, w - ctx.lineWidth), Math.max(1, h - ctx.lineWidth));
          if (h < 4) {
            ctx.fillStyle = "#a855f7";
            ctx.fillRect(xСтакана + 2, с.y - 2, 3, 4);
          }
        }
        if (крупная || ряд >= 11) {
          ctx.fillStyle = сильнейшая ? "#f3e8ff" : крупная ? "#d8b4fe" : "rgba(226,232,240,0.7)";
          ctx.textAlign = "left";
          ctx.font = `${сильнейшая ? "bold " : ""}${Math.min(11, Math.max(9, ряд - 3))}px ui-monospace, SFMono-Regular, monospace`;
          ctx.fillText(сокращ(с.usdt), xСтакана + 8, с.y);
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
        ctx.fillRect(xКластеров, Math.min(yA, yB), ширина - xКластеров, Math.abs(yB - yA));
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
          ctx.fillText(сокращ(всего), xСтакана - 3, к.y);
        }
      }

      // Лента: кружки по времени (новые справа), размер — по объёму сделки.
      const свежие = сделки.current.filter((с) => с.t >= сейчас - ЛЕНТА_СЕКУНД * 1000);
      const максСделки = Math.max(1, ...свежие.map((с) => с.usdt));
      for (const с of свежие) {
        const yy = y(с.цена);
        if (yy == null) continue;
        const x = ширЛенты - 6 - ((сейчас - с.t) / (ЛЕНТА_СЕКУНД * 1000)) * (ширЛенты - 12);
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
      ctx.restore();

      // Шапка колонок — своя полоса, строки под неё не заезжают.
      ctx.fillStyle = "#0d141b";
      ctx.fillRect(0, 0, ширина, ШАПКА_PX);
      ctx.strokeStyle = "rgba(255,255,255,0.06)";
      ctx.beginPath();
      ctx.moveTo(0, ШАПКА_PX - 0.5);
      ctx.lineTo(ширина, ШАПКА_PX - 0.5);
      ctx.stroke();
      ctx.font = "10px ui-sans-serif, system-ui";
      ctx.fillStyle = "rgba(139,154,171,0.85)";
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(`лента ${ЛЕНТА_СЕКУНД}с`, 6, ШАПКА_PX / 2);
      ctx.fillText(`кластеры ${КЛАСТЕРЫ_МИНУТ}м`, xКластеров + 4, ШАПКА_PX / 2);
      const спредPct = mid > 0 ? ((лучшийA - лучшийB) / mid) * 100 : 0;
      const устарел = сейчас - книга.current.t > 5_000;
      ctx.fillStyle = устарел ? "#f59e0b" : "rgba(139,154,171,0.85)";
      ctx.fillText(устарел ? "стакан устарел" : `стакан · спред ${спредPct.toFixed(2)}%`, xСтакана + 4, ШАПКА_PX / 2);
    };

    const таймер = window.setInterval(рисовать, 100);
    рисовать();
    return () => {
      window.clearInterval(таймер);
      наблюдатель.disconnect();
      узел.removeEventListener("dblclick", перецентровать);
    };
  }, [шкалаRef]);

  return (
    <div
      ref={корень}
      className="терминал-стакан"
      style={раскладка === "справа" || раскладка === "слева" ? { width: размер } : { height: размер }}
      title="Стакан на 100 уровней · двойной клик — цена по центру"
    >
      <canvas ref={холст} />
    </div>
  );
}
