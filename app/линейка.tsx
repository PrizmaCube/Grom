"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import type { IChartApi, ISeriesApi, SeriesType } from "lightweight-charts";

type Замер = { x0: number; y0: number; x1: number; y1: number; ц0: number; ц1: number; л0: number; л1: number };

function формат(цена: number): string {
  if (!(Math.abs(цена) > 0)) return "0";
  const знаков = Math.max(2, Math.min(10, 4 - Math.floor(Math.log10(Math.abs(цена)))));
  return цена.toFixed(знаков);
}

function длительность(секунд: number): string {
  const с = Math.round(Math.abs(секунд));
  const д = Math.floor(с / 86400);
  const ч = Math.floor((с % 86400) / 3600);
  const м = Math.floor((с % 3600) / 60);
  if (д) return `${д}д ${ч}ч`;
  if (ч) return `${ч}ч ${м}м`;
  return `${м}м`;
}

/**
 * Линейка как на бирже: зажать и протянуть — % изменения, разница цены, бары и время.
 * Включается кнопкой (один замер) или Alt+перетаскивание. Клик по готовому замеру его убирает;
 * эти клики не доходят до графика — ордер не выставится.
 */
export function ЛинейкаГрафика({
  холст,
  chartRef,
  серияRef,
  активна,
  секундБара,
  onГотово,
}: {
  холст: RefObject<HTMLDivElement | null>;
  chartRef: RefObject<IChartApi | null>;
  серияRef: RefObject<ISeriesApi<SeriesType> | null>;
  активна: boolean;
  секундБара: number;
  onГотово: () => void;
}) {
  const [замер, setЗамер] = useState<Замер | null>(null);
  const замерRef = useRef<Замер | null>(null);
  const активнаRef = useRef(активна);
  const готовоRef = useRef(onГотово);
  активнаRef.current = активна;
  готовоRef.current = onГотово;
  замерRef.current = замер;

  useEffect(() => {
    const узел = холст.current;
    if (!узел) return;
    let тянем = false;
    let глотать = false;

    const точка = (e: PointerEvent | MouseEvent) => {
      const r = узел.getBoundingClientRect();
      const x = e.clientX - r.left;
      const y = e.clientY - r.top;
      const цена = серияRef.current?.coordinateToPrice(y);
      const логика = chartRef.current?.timeScale().coordinateToLogical(x);
      return { x, y, цена: цена == null ? null : Number(цена), логика: логика == null ? null : Number(логика) };
    };

    const стоп = (e: Event) => {
      e.stopPropagation();
      e.preventDefault();
    };

    const вниз = (e: PointerEvent) => {
      if (e.button !== 0) return;
      if (замерRef.current && !тянем && !активнаRef.current && !e.altKey) {
        стоп(e);
        глотать = true;
        setЗамер(null);
        return;
      }
      if (!активнаRef.current && !e.altKey) return;
      const т = точка(e);
      if (т.цена == null || т.логика == null) return;
      стоп(e);
      тянем = true;
      глотать = true;
      setЗамер({ x0: т.x, y0: т.y, x1: т.x, y1: т.y, ц0: т.цена, ц1: т.цена, л0: т.логика, л1: т.логика });
    };

    const ход = (e: PointerEvent) => {
      if (!тянем) return;
      const т = точка(e);
      if (т.цена == null || т.логика == null) return;
      const ц = т.цена;
      const л = т.логика;
      setЗамер((з) => (з ? { ...з, x1: т.x, y1: т.y, ц1: ц, л1: л } : з));
    };

    const вверх = (e: PointerEvent) => {
      if (!тянем) return;
      тянем = false;
      стоп(e);
      готовоRef.current();
    };

    // Мышиные события — тоже: график ловит mousedown/click и поставил бы ордер.
    const глотатьМышь = (e: MouseEvent) => {
      if (тянем || глотать || активнаRef.current || e.altKey) стоп(e);
      if (e.type === "click") глотать = false;
    };

    узел.addEventListener("pointerdown", вниз, true);
    window.addEventListener("pointermove", ход, true);
    window.addEventListener("pointerup", вверх, true);
    for (const тип of ["mousedown", "mouseup", "click", "dblclick"] as const) узел.addEventListener(тип, глотатьМышь, true);
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setЗамер(null);
    };
    window.addEventListener("keydown", esc);
    return () => {
      узел.removeEventListener("pointerdown", вниз, true);
      window.removeEventListener("pointermove", ход, true);
      window.removeEventListener("pointerup", вверх, true);
      for (const тип of ["mousedown", "mouseup", "click", "dblclick"] as const) узел.removeEventListener(тип, глотатьМышь, true);
      window.removeEventListener("keydown", esc);
    };
  }, [холст, chartRef, серияRef]);

  if (!замер) return null;
  const вверхЦена = замер.ц1 >= замер.ц0;
  const pct = замер.ц0 > 0 ? ((замер.ц1 - замер.ц0) / замер.ц0) * 100 : 0;
  const баров = Math.round(замер.л1 - замер.л0);
  const лево = Math.min(замер.x0, замер.x1);
  const верх = Math.min(замер.y0, замер.y1);
  const ширина = Math.abs(замер.x1 - замер.x0);
  const высота = Math.abs(замер.y1 - замер.y0);
  const цвет = вверхЦена ? "34,197,94" : "244,63,94";
  return (
    <div className="линейка" aria-hidden="true">
      <div
        className="линейка-область"
        style={{ left: лево, top: верх, width: ширина, height: высота, background: `rgba(${цвет},0.14)`, borderColor: `rgba(${цвет},0.8)` }}
      />
      <svg className="линейка-стрелка" width="100%" height="100%">
        <line x1={замер.x0} y1={замер.y0} x2={замер.x1} y2={замер.y1} stroke={`rgb(${цвет})`} strokeWidth={1.5} strokeDasharray="4 3" />
      </svg>
      <div
        className="линейка-метка числа"
        style={{
          left: замер.x0 + (замер.x1 - замер.x0) / 2,
          top: вверхЦена ? верх - 6 : верх + высота + 6,
          transform: `translate(-50%, ${вверхЦена ? "-100%" : "0"})`,
          background: `rgb(${цвет})`,
        }}
      >
        <b>
          {pct >= 0 ? "+" : ""}
          {pct.toFixed(2)}%
        </b>
        <span>
          {замер.ц1 - замер.ц0 >= 0 ? "+" : ""}
          {формат(замер.ц1 - замер.ц0)}
        </span>
        <span>
          {Math.abs(баров)} бар · {длительность(баров * секундБара)}
        </span>
      </div>
    </div>
  );
}
