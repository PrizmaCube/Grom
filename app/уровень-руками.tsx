"use client";

import { useEffect, useRef, type RefObject } from "react";
import type { IChartApi, ISeriesApi, SeriesType } from "lightweight-charts";
import { запомнитьРучнойУровень, type РучнаяЛиния } from "./рабочий-уровень";

function секунды(значение: unknown): number {
  const n = Number(значение);
  if (!(n > 0)) return 0;
  return n > 10_000_000_000 ? Math.floor(n / 1000) : Math.floor(n);
}

/** Протяжка от первой вершины ко второй. Линия потом идёт до актуальной свечи. Esc снимает ручной уровень. */
export function РисованиеУровня({
  символ,
  холст,
  chartRef,
  серияRef,
  активна,
  onГотово,
  onНарисован,
}: {
  символ: string;
  холст: RefObject<HTMLDivElement | null>;
  chartRef: RefObject<IChartApi | null>;
  серияRef: RefObject<ISeriesApi<SeriesType> | null>;
  активна: boolean;
  onГотово: () => void;
  onНарисован: () => void;
}) {
  const активнаRef = useRef(активна);
  const готовоRef = useRef(onГотово);
  const нарисованRef = useRef(onНарисован);
  const символRef = useRef(символ);
  активнаRef.current = активна;
  готовоRef.current = onГотово;
  нарисованRef.current = onНарисован;
  символRef.current = символ;

  useEffect(() => {
    const узел = холст.current;
    if (!узел) return;
    let тянем = false;
    let глотать = false;
    let старт: { цена: number; время: number } | null = null;

    const точка = (e: PointerEvent) => {
      const r = узел.getBoundingClientRect();
      const x = e.clientX - r.left;
      const y = e.clientY - r.top;
      const цена = серияRef.current?.coordinateToPrice(y);
      const время = chartRef.current?.timeScale().coordinateToTime(x);
      return { цена: цена == null ? null : Number(цена), время: секунды(время) };
    };

    const стоп = (e: Event) => {
      e.stopPropagation();
      e.preventDefault();
    };

    const вниз = (e: PointerEvent) => {
      if (e.button !== 0 || !активнаRef.current) return;
      const т = точка(e);
      if (!(т.цена && т.цена > 0) || !(т.время > 0)) return;
      стоп(e);
      тянем = true;
      глотать = true;
      старт = { цена: т.цена, время: т.время };
    };

    const вверх = (e: PointerEvent) => {
      if (!тянем || !старт) return;
      тянем = false;
      стоп(e);
      const т = точка(e);
      const конец = т.цена && т.цена > 0 && т.время > 0 ? т : старт;
      const линия: РучнаяЛиния = { t0: старт.время, p0: старт.цена, t1: конец.время || старт.время, p1: конец.цена || старт.цена };
      запомнитьРучнойУровень(символRef.current, линия);
      старт = null;
      нарисованRef.current();
      готовоRef.current();
    };

    const глотатьМышь = (e: MouseEvent) => {
      if (тянем || глотать || активнаRef.current) стоп(e);
      if (e.type === "click") глотать = false;
    };

    узел.addEventListener("pointerdown", вниз, true);
    window.addEventListener("pointerup", вверх, true);
    for (const тип of ["mousedown", "mouseup", "click", "dblclick"] as const) узел.addEventListener(тип, глотатьМышь, true);
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || !активнаRef.current) return;
      запомнитьРучнойУровень(символRef.current, null);
      нарисованRef.current();
      готовоRef.current();
    };
    window.addEventListener("keydown", esc);
    return () => {
      узел.removeEventListener("pointerdown", вниз, true);
      window.removeEventListener("pointerup", вверх, true);
      for (const тип of ["mousedown", "mouseup", "click", "dblclick"] as const) узел.removeEventListener(тип, глотатьМышь, true);
      window.removeEventListener("keydown", esc);
    };
  }, [холст, chartRef, серияRef]);

  return null;
}
