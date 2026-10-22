"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  ПРАВИЛО_ПО_УМОЛЧАНИЮ,
  нормализоватьПравило,
  оценкаОтбора,
  прогнатьБектест,
  сеткаВокруг,
  type БарБектеста,
  type ПравилоПробоя,
} from "./бектест-логика";

type Пункт = { символ: string };

type СвечаОтвета = {
  время: number;
  открытие: number;
  максимум: number;
  минимум: number;
  закрытие: number;
};

type Отметка = {
  время: number;
  цена: number;
  вид: "пробой" | "закол";
  вверх: boolean;
  верен: boolean;
  уровень: number;
  телоAtr: number;
  заУровнемAtr: number;
  ходПроцент: number;
};

type Статистика = {
  свечей: number;
  пробоев: number;
  верныхПробоев: number;
  точностьПробоя: number | null;
  заколов: number;
  верныхЗаколов: number;
  точностьЗакола: number | null;
  лонгов: number;
  шортов: number;
  пояснение: string;
};

type Ответ = {
  ошибка?: string;
  символ: string;
  таймфрейм: string;
  показОт: number;
  бары: БарБектеста[];
  свечи: СвечаОтвета[];
  уровни: { время: number; цена: number }[];
  отметки: Отметка[];
  статистика: Статистика;
};

const КЛЮЧ_НАБОРОВ = "digash-бектест-наборы";
const КЛЮЧ_ПРАВИЛА = "digash-бектест-правило-2";

const ПОЛЯ: { ключ: keyof ПравилоПробоя; подпись: string; шаг: number; мин: number; макс: number; группа: "уровень" | "пробой" | "закол" }[] = [
  { ключ: "окно", подпись: "Край за сколько баров", шаг: 1, мин: 40, макс: 200, группа: "пробой" },
  { ключ: "телоПроцент", подпись: "Тело свечи, % цены", шаг: 0.05, мин: 0.2, макс: 3, группа: "пробой" },
  { ключ: "телоAtr", подпись: "Тело свечи, ATR", шаг: 0.1, мин: 0.15, макс: 4, группа: "пробой" },
  { ключ: "отрывПроцент", подпись: "Закрытие за краем, %", шаг: 0.05, мин: 0.05, макс: 1, группа: "пробой" },
  { ключ: "ходПроцент", подпись: "Ход за краем, %", шаг: 0.1, мин: 0.3, макс: 5, группа: "пробой" },
  { ключ: "ходОкно", подпись: "Свечей на этот ход", шаг: 1, мин: 6, макс: 120, группа: "пробой" },
  { ключ: "вершин", подпись: "Свечей сбоку от вершины", шаг: 1, мин: 2, макс: 10, группа: "закол" },
  { ключ: "касаний", подпись: "Минимум касаний", шаг: 1, мин: 2, макс: 8, группа: "закол" },
  { ключ: "допускAtr", подпись: "Допуск касания, ATR", шаг: 0.01, мин: 0.1, макс: 0.8, группа: "закол" },
  { ключ: "растяжение", подпись: "Касания растянуты на, баров", шаг: 1, мин: 6, макс: 80, группа: "закол" },
  { ключ: "дистанцияAtr", подпись: "Полка не дальше, ATR", шаг: 0.1, мин: 0.4, макс: 4, группа: "закол" },
  { ключ: "подход", подпись: "Свечей подхода с одной стороны", шаг: 1, мин: 1, макс: 8, группа: "закол" },
  { ключ: "закрытиеAtr", подпись: "Закрытие за полкой, ATR", шаг: 0.05, мин: 0.05, макс: 1, группа: "закол" },
  { ключ: "удержание", подпись: "Свечей у закола", шаг: 1, мин: 2, макс: 24, группа: "закол" },
  { ключ: "проколAtr", подпись: "Фитиль за уровнем, ATR", шаг: 0.01, мин: 0.02, макс: 1, группа: "закол" },
];

const ТАЙМФРЕЙМЫ = ["1m", "5m", "15m", "1h", "4h"] as const;
const ПЕРИОДЫ = [
  { часы: 6, подпись: "6 часов" },
  { часы: 12, подпись: "12 часов" },
  { часы: 24, подпись: "1 сутки" },
  { часы: 72, подпись: "3 суток" },
  { часы: 168, подпись: "7 суток" },
];

function секунды(время: number): number {
  return время > 10_000_000_000 ? Math.floor(время / 1000) : время;
}

function процент(значение: number | null): string {
  return значение == null ? "—" : `${значение.toFixed(1)}%`;
}

function времяТекста(время: number): string {
  const мс = время > 10_000_000_000 ? время : время * 1000;
  return new Date(мс).toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}

type Набор = { имя: string; правило: ПравилоПробоя };

function читатьПравило(): ПравилоПробоя {
  if (typeof window === "undefined") return ПРАВИЛО_ПО_УМОЛЧАНИЮ;
  try {
    return нормализоватьПравило(JSON.parse(window.localStorage.getItem(КЛЮЧ_ПРАВИЛА) ?? "null"));
  } catch {
    return ПРАВИЛО_ПО_УМОЛЧАНИЮ;
  }
}

function читатьНаборы(): Набор[] {
  if (typeof window === "undefined") return [];
  try {
    const сырые = JSON.parse(window.localStorage.getItem(КЛЮЧ_НАБОРОВ) ?? "[]") as Набор[];
    return Array.isArray(сырые) ? сырые.filter((н) => н?.имя && н.правило).slice(0, 30) : [];
  } catch {
    return [];
  }
}

export function Бектест({ каталог, onЗакрыть }: { каталог: Пункт[]; onЗакрыть: () => void }) {
  const [запрос, setЗапрос] = useState("");
  const [символ, setСимвол] = useState("BTC-USDT");
  const [символы, setСимволы] = useState<string[]>([]);
  const [таймфрейм, setТаймфрейм] = useState<(typeof ТАЙМФРЕЙМЫ)[number]>("1m");
  const [часы, setЧасы] = useState(24);
  const [правило, setПравило] = useState<ПравилоПробоя>(ПРАВИЛО_ПО_УМОЛЧАНИЮ);
  const [наборы, setНаборы] = useState<Набор[]>([]);
  const [имяНабора, setИмяНабора] = useState("");
  const [искатьПробой, setИскатьПробой] = useState(true);
  const [искатьЗакол, setИскатьЗакол] = useState(true);
  const [грузим, setГрузим] = useState(false);
  const [ошибка, setОшибка] = useState("");
  const [ответ, setОтвет] = useState<Ответ | null>(null);
  const [лишние, setЛишние] = useState<number[]>([]);
  const [оптимизирую, setОптимизирую] = useState(false);
  const [отчёт, setОтчёт] = useState("");
  const холст = useRef<HTMLDivElement>(null);
  const файл = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setПравило(читатьПравило());
    setНаборы(читатьНаборы());
    void (async () => {
      try {
        const r = await fetch("/api/backtest?список=1", { cache: "no-store" });
        const json = (await r.json()) as { символы?: string[]; ошибка?: string };
        if (r.ok && json.символы?.length) setСимволы(json.символы);
      } catch {
        /* останется каталог сетки */
      }
    })();
  }, []);

  const список = useMemo(() => {
    const база = символы.length ? символы : каталог.map((м) => м.символ);
    const уникальные = [...new Set(база)].sort();
    const текст = запрос.trim().toUpperCase();
    return текст ? уникальные.filter((с) => с.includes(текст)) : уникальные;
  }, [каталог, символы, запрос]);

  const сделки = useMemo(
    () => (ответ?.отметки ?? []).filter((м) => м.вид === "пробой").map((м, i) => ({ ...м, номер: i + 1 })),
    [ответ]
  );

  useEffect(() => {
    if (!ответ || !холст.current) return;
    const узел = холст.current;
    let снято = false;
    let chart: { remove: () => void } | null = null;
    void (async () => {
      const { CandlestickSeries, ColorType, LineSeries, createChart, createSeriesMarkers } = await import("lightweight-charts");
      if (снято || !узел) return;
      const график = createChart(узел, {
        autoSize: true,
        layout: {
          background: { type: ColorType.Solid, color: "transparent" },
          textColor: "#9aa6b2",
          fontSize: 12,
          attributionLogo: false,
        },
        grid: {
          vertLines: { color: "rgba(255,255,255,0.04)" },
          horzLines: { color: "rgba(255,255,255,0.04)" },
        },
        rightPriceScale: { borderVisible: false },
        timeScale: { borderVisible: false, timeVisible: true, secondsVisible: false },
      });
      chart = график;
      const свечи = график.addSeries(CandlestickSeries, {
        upColor: "#26a69a",
        downColor: "#ef5350",
        borderUpColor: "#26a69a",
        borderDownColor: "#ef5350",
        wickUpColor: "#26a69a",
        wickDownColor: "#ef5350",
      });
      свечи.setData(
        ответ.свечи.map((с) => ({
          time: секунды(с.время) as import("lightweight-charts").UTCTimestamp,
          open: с.открытие,
          high: с.максимум,
          low: с.минимум,
          close: с.закрытие,
        }))
      );
      const линия = график.addSeries(LineSeries, { color: "#64b5f6", lineWidth: 2, priceLineVisible: false, lastValueVisible: false });
      линия.setData(
        ответ.уровни.map((у) => ({
          time: секунды(у.время) as import("lightweight-charts").UTCTimestamp,
          value: у.цена,
        }))
      );
      const метки = [...ответ.отметки]
        .sort((а, б) => а.время - б.время)
        .map((м) => ({
          time: секунды(м.время) as import("lightweight-charts").UTCTimestamp,
          position: (м.вверх ? "belowBar" : "aboveBar") as "belowBar" | "aboveBar",
          shape: (м.вид === "закол" ? "circle" : м.вверх ? "arrowUp" : "arrowDown") as "circle" | "arrowUp" | "arrowDown",
          color: м.вид === "закол" ? "#fb923c" : м.верен ? "#86efac" : "#fca5a5",
          text: м.вид === "пробой" ? String(сделки.find((сд) => сд.время === м.время)?.номер ?? "") : "",
        }));
      createSeriesMarkers(свечи, метки);
      график.timeScale().fitContent();
    })();
    return () => {
      снято = true;
      chart?.remove();
    };
  }, [ответ, сделки]);

  async function провести() {
    const выбран = символ.trim().toUpperCase();
    if (!/^[A-Z0-9]{2,15}-USDT$/.test(выбран)) {
      setОшибка("Выберите монету из списка, например BTC-USDT");
      return;
    }
    setГрузим(true);
    setОшибка("");
    const п = new URLSearchParams({
      символ: выбран,
      таймфрейм,
      часы: String(часы),
      вершин: String(правило.вершин),
      окно: String(правило.окно),
      касаний: String(правило.касаний),
      допуск: String(правило.допускAtr),
      растяжение: String(правило.растяжение),
      дистанция: String(правило.дистанцияAtr),
      прокол: String(правило.проколAtr),
      тело: String(правило.телоAtr),
      телоПроцент: String(правило.телоПроцент),
      отрыв: String(правило.отрывПроцент),
      закрытие: String(правило.закрытиеAtr),
      удержание: String(правило.удержание),
      ход: String(правило.ходПроцент),
      ходОкно: String(правило.ходОкно),
      подход: String(правило.подход),
      пробой: искатьПробой ? "1" : "0",
      закол: искатьЗакол ? "1" : "0",
    });
    try {
      const r = await fetch(`/api/backtest?${п}`, { cache: "no-store" });
      const json = (await r.json()) as Ответ;
      if (!r.ok || json.ошибка) {
        setОтвет(null);
        setОшибка(json.ошибка || "Бектест не посчитался");
        return;
      }
      setОтвет(json);
      setЛишние([]);
      setОтчёт("");
    } catch (e) {
      setОтвет(null);
      setОшибка(e instanceof Error ? e.message : "Нет связи с сервером");
    } finally {
      setГрузим(false);
    }
  }

  function запомнить(следующее: ПравилоПробоя) {
    const чистое = нормализоватьПравило(следующее);
    setПравило(чистое);
    window.localStorage.setItem(КЛЮЧ_ПРАВИЛА, JSON.stringify(чистое));
  }

  function сохранитьНабор() {
    const имя = имяНабора.trim();
    if (!имя) {
      setОшибка("Дайте настройке имя, чтобы сохранить");
      return;
    }
    const след = [{ имя, правило }, ...наборы.filter((н) => н.имя !== имя)].slice(0, 30);
    setНаборы(след);
    window.localStorage.setItem(КЛЮЧ_НАБОРОВ, JSON.stringify(след));
    setОшибка("");
  }

  function скачатьНабор() {
    const файлJson = new Blob([JSON.stringify(правило, null, 2)], { type: "application/json" });
    const ссылка = document.createElement("a");
    ссылка.href = URL.createObjectURL(файлJson);
    ссылка.download = `${имяНабора.trim() || "пробой"}.json`;
    ссылка.click();
    URL.revokeObjectURL(ссылка.href);
  }

  async function открытьФайл(выбранный: File | undefined) {
    if (!выбранный) return;
    try {
      const json = JSON.parse(await выбранный.text()) as Partial<ПравилоПробоя>;
      запомнить(нормализоватьПравило(json));
      setОшибка("");
    } catch {
      setОшибка("Файл настройки не читается");
    }
  }

  function применить(бары: БарБектеста[], показОт: number, следующее: ПравилоПробоя) {
    const итог = прогнатьБектест(бары, показОт, следующее, { пробой: искатьПробой, закол: искатьЗакол });
    const окно = бары.slice(показОт);
    setОтвет((было) =>
      было
        ? {
            ...было,
            свечи: окно.map((б) => ({ время: б.время, открытие: б.open, максимум: б.high, минимум: б.low, закрытие: б.close })),
            уровни: итог.уровни,
            отметки: итог.отметки,
            статистика: итог.статистика,
          }
        : было
    );
    запомнить(следующее);
  }

  async function оптимизировать() {
    if (!ответ?.бары?.length) return;
    if (!лишние.length) {
      setОшибка("Отметьте сделки, которые не являются пробоем");
      return;
    }
    const оставить = сделки.filter((сд) => !лишние.includes(сд.время)).map((сд) => сд.время);
    setОптимизирую(true);
    setОшибка("");
    const сетка = сеткаВокруг(правило);
    let лучшее = правило;
    let лучшая = оценкаОтбора(ответ.бары, ответ.показОт, правило, оставить, лишние);
    for (let i = 0; i < сетка.length; i += 1) {
      const оценка = оценкаОтбора(ответ.бары, ответ.показОт, сетка[i], оставить, лишние);
      const лучше =
        оценка.очки > лучшая.очки || (оценка.очки === лучшая.очки && оценка.пробоев < лучшая.пробоев);
      if (лучше) {
        лучшая = оценка;
        лучшее = сетка[i];
      }
      if (i % 12 === 0) await new Promise((r) => setTimeout(r, 0));
    }
    применить(ответ.бары, ответ.показОт, лучшее);
    setЛишние([]);
    setОтчёт(
      `Убрано лишних ${лучшая.убрано} из ${лучшая.лишнихБыло}. Нужные пробои оставлены: ${лучшая.оставлено} из ${лучшая.нужно}. Новых меток: ${лучшая.новых}. Тело ${правило.телоAtr} → ${лучшее.телоAtr} ATR, закрытие ${правило.закрытиеAtr} → ${лучшее.закрытиеAtr} ATR.`
    );
    setОптимизирую(false);
  }

  const с = ответ?.статистика;

  return (
    <section className="бектест">
      <header className="бектест-шапка">
        <div>
          <h1>Бектест</h1>
          <p>Пробой и закол на истории BingX. Сделки на счёт не отправляются.</p>
        </div>
        <button type="button" className="терминал-кнопка" onClick={onЗакрыть}>
          К сетке
        </button>
      </header>

      <form
        className="бектест-форма"
        onSubmit={(e) => {
          e.preventDefault();
          void провести();
        }}
      >
        <label className="бектест-монета">
          Инструмент · {символы.length || список.length} на бирже
          <input value={запрос} placeholder="поиск, например DOGE" onChange={(e) => setЗапрос(e.target.value.toUpperCase())} />
          <select value={символ} onChange={(e) => setСимвол(e.target.value)} size={6}>
            {список.map((имя) => (
              <option key={имя} value={имя}>
                {имя}
              </option>
            ))}
          </select>
        </label>
        <div className="бектест-тф">
          <span>Таймфрейм</span>
          <div>
            {ТАЙМФРЕЙМЫ.map((тф) => (
              <button key={тф} type="button" data-on={таймфрейм === тф} onClick={() => setТаймфрейм(тф)}>
                {тф}
              </button>
            ))}
          </div>
        </div>
        <label>
          Период
          <select value={часы} onChange={(e) => setЧасы(Number(e.target.value))}>
            {ПЕРИОДЫ.map((п) => (
              <option key={п.часы} value={п.часы}>
                {п.подпись}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" className="бектест-пуск" disabled={грузим}>
          {грузим ? "Считаю…" : "Провести бектест"}
        </button>
      </form>

      <fieldset className="бектест-правило">
        <legend>Определение</legend>
        <div className="бектест-режимы">
          <label>
            <input type="checkbox" checked={искатьПробой} onChange={(e) => setИскатьПробой(e.target.checked)} />
            Пробой
          </label>
          <label>
            <input type="checkbox" checked={искатьЗакол} onChange={(e) => setИскатьЗакол(e.target.checked)} />
            Закол
          </label>
        </div>
        {ПОЛЯ.filter((поле) => поле.группа === "уровень" || (поле.группа === "пробой" && искатьПробой) || (поле.группа === "закол" && искатьЗакол)).map((поле) => (
          <label key={поле.ключ}>
            {поле.подпись}
            <input
              type="number"
              min={поле.мин}
              max={поле.макс}
              step={поле.шаг}
              value={правило[поле.ключ]}
              onChange={(e) => {
                const n = Number(e.target.value);
                if (Number.isFinite(n)) setПравило({ ...правило, [поле.ключ]: n });
              }}
              onBlur={() => запомнить(правило)}
            />
          </label>
        ))}
        <div className="бектест-наборы">
          <input value={имяНабора} placeholder="имя настройки" onChange={(e) => setИмяНабора(e.target.value)} />
          <button type="button" onClick={сохранитьНабор}>
            Сохранить
          </button>
          <button type="button" onClick={скачатьНабор}>
            Скачать
          </button>
          <button type="button" onClick={() => файл.current?.click()}>
            Открыть файл
          </button>
          <button type="button" onClick={() => запомнить(ПРАВИЛО_ПО_УМОЛЧАНИЮ)}>
            Сбросить
          </button>
          <input
            ref={файл}
            type="file"
            accept="application/json,.json"
            hidden
            onChange={(e) => {
              void открытьФайл(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
          {наборы.length ? (
            <select
              value=""
              onChange={(e) => {
                const набор = наборы.find((н) => н.имя === e.target.value);
                if (набор) {
                  запомнить(набор.правило);
                  setИмяНабора(набор.имя);
                }
              }}
            >
              <option value="">Сохранённые…</option>
              {наборы.map((н) => (
                <option key={н.имя} value={н.имя}>
                  {н.имя}
                </option>
              ))}
            </select>
          ) : null}
        </div>
      </fieldset>

      {ошибка ? <p className="бектест-ошибка">{ошибка}</p> : null}

      <div className="бектест-график" ref={холст} data-пусто={ответ ? "false" : "true"}>
        {ответ ? null : <span>Выберите монету и нажмите «Провести бектест»</span>}
      </div>

      {с ? (
        <div className="бектест-стат">
          {искатьПробой ? (
            <article>
              <em>Точность пробоя</em>
              <b className={с.точностьПробоя != null && с.точностьПробоя >= 50 ? "text-emerald-400" : "text-amber-300"}>{процент(с.точностьПробоя)}</b>
              <span>
                удержались {с.верныхПробоев} из {с.пробоев}
              </span>
            </article>
          ) : null}
          {искатьЗакол ? (
            <article>
              <em>Точность закола</em>
              <b>{процент(с.точностьЗакола)}</b>
              <span>
                отскочили {с.верныхЗаколов} из {с.заколов}
              </span>
            </article>
          ) : null}
          <article>
            <em>Входы</em>
            <b>
              {с.лонгов} лонг · {с.шортов} шорт
            </b>
            <span>свечей на графике {с.свечей}</span>
          </article>
          <p>{с.пояснение} Номер на графике — номер сделки в списке. Зелёный — цена ушла за уровень ещё на заданный процент. Красный — только пересечение. Оранжевый круг — закол.</p>
          {отчёт ? <p>{отчёт}</p> : null}
          {искатьПробой && сделки.length ? (
            <div className="бектест-сделки">
              <div className="бектест-сделки-шапка">
                <b>Сделки</b>
                <button type="button" onClick={() => void оптимизировать()} disabled={оптимизирую || !лишние.length}>
                  {оптимизирую ? "Подбираю порог…" : `Оптимизировать${лишние.length ? ` · лишних ${лишние.length}` : ""}`}
                </button>
              </div>
              <p>Отметьте сделки, которые не являются пробоем. Нужные оставьте без галочки.</p>
              {сделки.map((сд) => (
                <label key={сд.время} className={лишние.includes(сд.время) ? "бектест-сделка бектест-сделка-лишняя" : "бектест-сделка"}>
                  <input
                    type="checkbox"
                    checked={лишние.includes(сд.время)}
                    onChange={(e) =>
                      setЛишние((было) => (e.target.checked ? [...было, сд.время] : было.filter((t) => t !== сд.время)))
                    }
                  />
                  <span className={сд.верен ? "text-emerald-400" : "text-rose-300"}>№{сд.номер}</span>
                  <span>{сд.вверх ? "лонг" : "шорт"}</span>
                  <span>{времяТекста(сд.время)}</span>
                  <span>тело {сд.телоAtr.toFixed(2)} ATR</span>
                  <span>за уровнем {сд.заУровнемAtr.toFixed(2)} ATR</span>
                  <span>ход {сд.ходПроцент.toFixed(2)}%</span>
                  <span>{сд.верен ? `есть ${правило.ходПроцент}%` : `нет ${правило.ходПроцент}%`}</span>
                </label>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
