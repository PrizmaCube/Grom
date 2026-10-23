"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  ПРАВИЛО_ПО_УМОЛЧАНИЮ,
  СДЕЛКА_ПО_УМОЛЧАНИЮ,
  нормализоватьПравило,
  нормализоватьСделку,
  оценкаОтбора,
  прогнатьБектест,
  прогнатьСделки,
  сеткаВокруг,
  type БарБектеста,
  type ПравилоПробоя,
  type ПравилоСделки,
  type СделкаБектеста,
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

type Кратко = {
  ошибка?: string;
  символ: string;
  статистика?: Статистика;
  сделки?: {
    сделок: number;
    невзятых: number;
    побед: number;
    винрейт: number | null;
    суммаПроцент: number;
  } | null;
};

type СтрокаТопа = {
  символ: string;
  пробоев: number;
  верных: number;
  точность: number | null;
  лонгов: number;
  шортов: number;
  сделок?: number;
  победСделок?: number;
  винрейтСделок?: number | null;
  суммаПроцент?: number;
  невзятых?: number;
  ошибка?: string;
};

const КЛЮЧ_НАБОРОВ = "digash-бектест-наборы";
const КЛЮЧ_ПРАВИЛА = "digash-бектест-правило-3";
const КЛЮЧ_СДЕЛКИ = "digash-бектест-сделка";

const ПОЛЯ: { ключ: keyof ПравилоПробоя; подпись: string; шаг: number; мин: number; макс: number }[] = [
  { ключ: "окно", подпись: "Край, баров", шаг: 1, мин: 40, макс: 200 },
  { ключ: "телоAtr", подпись: "Тело, ATR", шаг: 0.1, мин: 0.15, макс: 8 },
  { ключ: "телоПроцент", подпись: "Тело, % цены", шаг: 0.05, мин: 0.2, макс: 3 },
  { ключ: "отрывПроцент", подпись: "Закрытие за краем, %", шаг: 0.05, мин: 0.05, макс: 1 },
  { ключ: "ходПроцент", подпись: "Ход дальше, %", шаг: 0.1, мин: 0.3, макс: 5 },
  { ключ: "ходОкно", подпись: "Свечей на ход", шаг: 1, мин: 6, макс: 120 },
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

function форматЦены(цена: number): string {
  if (!(цена > 0)) return "—";
  if (цена >= 100) return цена.toFixed(2);
  if (цена >= 1) return цена.toFixed(4);
  if (цена >= 0.01) return цена.toFixed(6);
  return цена.toFixed(8);
}

function времяТекста(время: number): string {
  const мс = время > 10_000_000_000 ? время : время * 1000;
  return new Date(мс).toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}

function свечиГрафика(свечи: СвечаОтвета[]) {
  const виденные = new Set<number>();
  const точки = [];
  for (const с of свечи) {
    const time = секунды(с.время);
    if (виденные.has(time)) continue;
    виденные.add(time);
    точки.push({
      time: time as import("lightweight-charts").UTCTimestamp,
      open: с.открытие,
      high: с.максимум,
      low: с.минимум,
      close: с.закрытие,
    });
  }
  точки.sort((а, б) => а.time - б.time);
  return точки;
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
  const [символ, setСимвол] = useState(каталог.find((м) => м.символ !== "BTC-USDT")?.символ || каталог[0]?.символ || "ETH-USDT");
  const [символы, setСимволы] = useState<string[]>([]);
  const [таймфрейм, setТаймфрейм] = useState<(typeof ТАЙМФРЕЙМЫ)[number]>("1m");
  const [часы, setЧасы] = useState(24);
  const [правило, setПравило] = useState<ПравилоПробоя>(ПРАВИЛО_ПО_УМОЛЧАНИЮ);
  const [сделкиВкл, setСделкиВкл] = useState(true);
  const [сделка, setСделка] = useState<ПравилоСделки>(СДЕЛКА_ПО_УМОЛЧАНИЮ);
  const [наборы, setНаборы] = useState<Набор[]>([]);
  const [имяНабора, setИмяНабора] = useState("");
  const [вид, setВид] = useState<"монета" | "топ">("монета");
  const [грузим, setГрузим] = useState(false);
  const [грузимТоп, setГрузимТоп] = useState(false);
  const [прогрессТопа, setПрогрессТопа] = useState("");
  const [топ, setТоп] = useState<СтрокаТопа[]>([]);
  const [ошибка, setОшибка] = useState("");
  const [ответ, setОтвет] = useState<Ответ | null>(null);
  const [лишние, setЛишние] = useState<number[]>([]);
  const [оптимизирую, setОптимизирую] = useState(false);
  const [отчёт, setОтчёт] = useState("");
  const [выбранная, setВыбранная] = useState<number | null>(null);
  const холст = useRef<HTMLDivElement>(null);
  const графикСсылка = useRef<{ timeScale: () => { setVisibleLogicalRange: (диапазон: { from: number; to: number }) => void; fitContent: () => void } } | null>(null);
  const файл = useRef<HTMLInputElement>(null);
  const правилоСсылка = useRef(правило);
  const номерЗапроса = useRef(0);
  правилоСсылка.current = правило;

  useEffect(() => {
    const свежее = читатьПравило();
    setПравило(свежее);
    window.localStorage.setItem(КЛЮЧ_ПРАВИЛА, JSON.stringify(свежее));
    try {
      setСделка(нормализоватьСделку(JSON.parse(window.localStorage.getItem(КЛЮЧ_СДЕЛКИ) ?? "null")));
    } catch {
      setСделка(СДЕЛКА_ПО_УМОЛЧАНИЮ);
    }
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
    const найденные = текст ? уникальные.filter((с) => с.includes(текст)) : уникальные;
    return найденные.includes(символ) ? найденные : [символ, ...найденные];
  }, [каталог, символы, запрос, символ]);

  const сделки = useMemo(
    () => (ответ?.отметки ?? []).filter((м) => м.вид === "пробой").map((м, i) => ({ ...м, номер: i + 1 })),
    [ответ]
  );

  const итогТопа = useMemo(() => {
    const живые = топ.filter((м) => !м.ошибка);
    const пробоев = живые.reduce((с, м) => с + м.пробоев, 0);
    const верных = живые.reduce((с, м) => с + м.верных, 0);
    return {
      пробоев,
      верных,
      точность: пробоев ? (верных / пробоев) * 100 : null,
      лонгов: живые.reduce((с, м) => с + м.лонгов, 0),
      шортов: живые.reduce((с, м) => с + м.шортов, 0),
      сделок: живые.reduce((с, м) => с + (м.сделок ?? 0), 0),
      победСделок: живые.reduce((с, м) => с + (м.победСделок ?? 0), 0),
      суммаПроцент: живые.reduce((с, м) => с + (м.суммаПроцент ?? 0), 0),
      невзятых: живые.reduce((с, м) => с + (м.невзятых ?? 0), 0),
    };
  }, [топ]);

  function параметрыЗапроса(выбран: string, кратко: boolean) {
    const правилоСейчас = правилоСсылка.current;
    const п = new URLSearchParams({
      символ: выбран,
      таймфрейм,
      часы: String(часы),
      окно: String(правилоСейчас.окно),
      тело: String(правилоСейчас.телоAtr),
      телоПроцент: String(правилоСейчас.телоПроцент),
      отрыв: String(правилоСейчас.отрывПроцент),
      ход: String(правилоСейчас.ходПроцент),
      ходОкно: String(правилоСейчас.ходОкно),
      пробой: "1",
      закол: "0",
    });
    if (кратко) п.set("кратко", "1");
    if (сделкиВкл) {
      п.set("сделки", "1");
      п.set("тейк", String(сделка.тейкПроцент));
      п.set("стоп", String(сделка.стопПроцент));
      п.set("трейлинг", сделка.трейлинг ? "1" : "0");
      п.set("трейлингСтарт", String(сделка.трейлингСтарт));
      п.set("трейлингШаг", String(сделка.трейлингПроцент));
      п.set("где", сделка.где);
      п.set("отступ", String(сделка.отступПроцент));
      п.set("ожидание", String(сделка.ожидание));
      п.set("максСвечей", String(сделка.максСвечей));
    }
    return п;
  }

  async function провести(явный?: string) {
    const выбран = (явный ?? символ).trim().toUpperCase();
    if (!/^[A-Z0-9]{2,15}-USDT$/.test(выбран)) {
      setОшибка("Выберите монету из списка");
      return;
    }
    const номер = ++номерЗапроса.current;
    setГрузим(true);
    setОшибка("");
    setОтвет(null);
    try {
      const r = await fetch(`/api/backtest?${параметрыЗапроса(выбран, false)}`, { cache: "no-store" });
      const json = (await r.json()) as Ответ;
      if (номер !== номерЗапроса.current) return;
      if (!r.ok || json.ошибка || json.символ !== выбран) {
        setОшибка(json.ошибка || "Свечи этой монеты не загрузились");
        return;
      }
      setОтвет(json);
      setЛишние([]);
      setОтчёт("");
      setВыбранная(null);
    } catch (e) {
      if (номер !== номерЗапроса.current) return;
      setОшибка(e instanceof Error ? e.message : "Нет связи с сервером");
    } finally {
      if (номер === номерЗапроса.current) setГрузим(false);
    }
  }

  const провестиСсылка = useRef(провести);
  провестиСсылка.current = провести;

  useEffect(() => {
    if (вид !== "монета") return;
    void провестиСсылка.current(символ);
  }, [символ, таймфрейм, часы, вид]);

  useEffect(() => {
    if (!ответ || ответ.символ !== символ || !холст.current) return;
    const узел = холст.current;
    const снимок = ответ;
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
      const ряд = график.addSeries(CandlestickSeries, {
        upColor: "#3dd68c",
        downColor: "#ff5d73",
        borderUpColor: "#3dd68c",
        borderDownColor: "#ff5d73",
        wickUpColor: "#3dd68c",
        wickDownColor: "#ff5d73",
      });
      ряд.setData(свечиГрафика(снимок.свечи));
      const линия = график.addSeries(LineSeries, { color: "#7dd3fc", lineWidth: 2, priceLineVisible: false, lastValueVisible: false });
      const уровниВидены = new Set<number>();
      линия.setData(
        снимок.уровни
          .map((у) => ({ time: секунды(у.время) as import("lightweight-charts").UTCTimestamp, value: у.цена }))
          .filter((у) => (уровниВидены.has(у.time) ? false : (уровниВидены.add(у.time), true)))
          .sort((а, б) => а.time - б.time)
      );
      createSeriesMarkers(
        ряд,
        [...снимок.отметки]
          .filter((м) => м.вид === "пробой")
          .sort((а, б) => а.время - б.время)
          .map((м) => ({
            time: секунды(м.время) as import("lightweight-charts").UTCTimestamp,
            position: (м.вверх ? "belowBar" : "aboveBar") as "belowBar" | "aboveBar",
            shape: (м.вверх ? "arrowUp" : "arrowDown") as "arrowUp" | "arrowDown",
            color: м.верен ? "#86efac" : "#fca5a5",
            text: String(сделки.find((сд) => сд.время === м.время)?.номер ?? ""),
          }))
      );
      графикСсылка.current = график;
      график.timeScale().fitContent();
    })();
    return () => {
      снято = true;
      графикСсылка.current = null;
      chart?.remove();
    };
  }, [ответ, символ, сделки]);

  function приблизить(время: number) {
    const график = графикСсылка.current;
    if (!график || !ответ) return;
    const точки = свечиГрафика(ответ.свечи);
    const цель = секунды(время);
    let индекс = точки.findIndex((т) => т.time >= цель);
    if (индекс < 0) индекс = Math.max(0, точки.length - 1);
    график.timeScale().setVisibleLogicalRange({
      from: Math.max(-2, индекс - 42),
      to: индекс + Math.max(правило.ходОкно + 8, 22),
    });
  }

  function показатьСделку(время: number) {
    setВыбранная(время);
    приблизить(время);
    document.querySelector(".бектест-график")?.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  async function провестиТоп() {
    setГрузимТоп(true);
    setОшибка("");
    setТоп([]);
    setПрогрессТопа("Беру текущий топ…");
    try {
      const рынок = await fetch("/api/rynok", { cache: "no-store" });
      const json = (await рынок.json()) as { монеты?: { символ: string }[]; ошибка?: string };
      const имена = (json.монеты ?? []).map((м) => м.символ).filter((с) => /^[A-Z0-9]{2,15}-USDT$/.test(с)).slice(0, 9);
      if (!имена.length) throw new Error(json.ошибка || "Топ сейчас пуст");
      const ряды: СтрокаТопа[] = [];
      for (let i = 0; i < имена.length; i += 1) {
        const имя = имена[i];
        setПрогрессТопа(`${i + 1} / ${имена.length} · ${имя.replace("-USDT", "")}`);
        try {
          const r = await fetch(`/api/backtest?${параметрыЗапроса(имя, true)}`, { cache: "no-store" });
          const ответМонеты = (await r.json()) as Кратко;
          const стат = ответМонеты.статистика;
          ряды.push({
            символ: имя,
            пробоев: стат?.пробоев ?? 0,
            верных: стат?.верныхПробоев ?? 0,
            точность: стат?.точностьПробоя ?? null,
            лонгов: стат?.лонгов ?? 0,
            шортов: стат?.шортов ?? 0,
            сделок: ответМонеты.сделки?.сделок ?? 0,
            победСделок: ответМонеты.сделки?.побед ?? 0,
            винрейтСделок: ответМонеты.сделки?.винрейт ?? null,
            суммаПроцент: ответМонеты.сделки?.суммаПроцент ?? 0,
            невзятых: ответМонеты.сделки?.невзятых ?? 0,
            ошибка: ответМонеты.ошибка,
          });
        } catch (e) {
          ряды.push({ символ: имя, пробоев: 0, верных: 0, точность: null, лонгов: 0, шортов: 0, ошибка: e instanceof Error ? e.message : "нет свечей" });
        }
        setТоп([...ряды]);
      }
      setПрогрессТопа("");
    } catch (e) {
      setОшибка(e instanceof Error ? e.message : "Топ не посчитался");
      setПрогрессТопа("");
    } finally {
      setГрузимТоп(false);
    }
  }

  function запомнить(следующее: ПравилоПробоя) {
    const чистое = нормализоватьПравило(следующее);
    setПравило(чистое);
    правилоСсылка.current = чистое;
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
    const итог = прогнатьБектест(бары, показОт, следующее, { пробой: true, закол: false });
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
    if (!ответ?.бары?.length || ответ.символ !== символ) return;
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
      const лучше = оценка.очки > лучшая.очки || (оценка.очки === лучшая.очки && оценка.пробоев < лучшая.пробоев);
      if (лучше) {
        лучшая = оценка;
        лучшее = сетка[i];
      }
      if (i % 12 === 0) await new Promise((r) => setTimeout(r, 0));
    }
    применить(ответ.бары, ответ.показОт, лучшее);
    setЛишние([]);
    setОтчёт(
      `Убрано лишних ${лучшая.убрано} из ${лучшая.лишнихБыло}. Нужные пробои: ${лучшая.оставлено} из ${лучшая.нужно}. Тело ${правило.телоAtr} → ${лучшее.телоAtr} ATR, ${правило.телоПроцент} → ${лучшее.телоПроцент}% цены.`
    );
    setОптимизирую(false);
  }

  const с = ответ && ответ.символ === символ ? ответ.статистика : null;
  const имяМонеты = (ответ?.символ === символ ? ответ.символ : символ).replace("-USDT", "");
  const выбраннаяСделка = сделки.find((сд) => сд.время === выбранная) ?? null;
  const разборСделок = useMemo(() => {
    if (!сделкиВкл || !ответ || ответ.символ !== символ) return null;
    return прогнатьСделки(ответ.бары, ответ.отметки, сделка);
  }, [сделкиВкл, ответ, символ, сделка]);
  const сделкаПоВремени = useMemo(() => {
    const карта = new Map<number, СделкаБектеста>();
    for (const ряд of разборСделок?.сделки ?? []) карта.set(ряд.время, ряд);
    return карта;
  }, [разборСделок]);

  function запомнитьСделку(следующее: ПравилоСделки) {
    const чистое = нормализоватьСделку(следующее);
    setСделка(чистое);
    window.localStorage.setItem(КЛЮЧ_СДЕЛКИ, JSON.stringify(чистое));
  }

  return (
    <section className="бектест">
      <header className="бектест-шапка">
        <div>
          <p className="бектест-надпись">Digash · история</p>
          <h1>Бектест пробоя</h1>
          <p>Последний конфиг живого входа. Ордера на счёт не отправляются.</p>
        </div>
        <div className="бектест-чипы" aria-label="текущий конфиг">
          <span>край {правило.окно}</span>
          <span>тело {правило.телоAtr} ATR</span>
          <span>тело {правило.телоПроцент}%</span>
          <span>за краем {правило.отрывПроцент}%</span>
          <span>ход {правило.ходПроцент}% / {правило.ходОкно}</span>
          {сделкиВкл ? (
            <span>
              тейк {сделка.тейкПроцент}% · стоп {сделка.стопПроцент}%
            </span>
          ) : null}
        </div>
        <button type="button" className="бектест-закрыть" onClick={onЗакрыть}>
          К сетке
        </button>
      </header>

      <div className="бектест-переключатель" role="tablist">
        <button type="button" data-on={вид === "монета"} onClick={() => setВид("монета")}>
          Одна монета
        </button>
        <button type="button" data-on={вид === "топ"} onClick={() => setВид("топ")}>
          Топ 9
        </button>
      </div>

      {вид === "монета" ? (
        <form
          className="бектест-форма"
          onSubmit={(e) => {
            e.preventDefault();
            void провести();
          }}
        >
          <label className="бектест-монета">
            Инструмент
            <input value={запрос} placeholder="Поиск, например AGT" onChange={(e) => setЗапрос(e.target.value.toUpperCase())} />
            <select
              value={символ}
              aria-label="инструмент бектеста"
              onChange={(e) => {
                setСимвол(e.target.value);
                setВид("монета");
              }}
            >
              {список.map((имя) => (
                <option key={имя} value={имя}>
                  {имя.replace("-USDT", "")}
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
            {грузим ? `Свечи ${имяМонеты}…` : "Обновить"}
          </button>
        </form>
      ) : (
        <div className="бектест-форма">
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
          <button type="button" className="бектест-пуск" disabled={грузимТоп} onClick={() => void провестиТоп()}>
            {грузимТоп ? прогрессТопа || "Считаю топ…" : "Прогнать топ 9"}
          </button>
        </div>
      )}

      <fieldset className="бектест-правило">
        <legend>Конфиг пробоя</legend>
        {ПОЛЯ.map((поле) => (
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
          <input value={имяНабора} placeholder="Имя настройки" onChange={(e) => setИмяНабора(e.target.value)} />
          <button type="button" onClick={сохранитьНабор}>
            Сохранить
          </button>
          <button type="button" onClick={скачатьНабор}>
            Скачать
          </button>
          <button type="button" onClick={() => файл.current?.click()}>
            Открыть
          </button>
          <button type="button" onClick={() => запомнить(ПРАВИЛО_ПО_УМОЛЧАНИЮ)}>
            Последний конфиг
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

      <fieldset className="бектест-правило">
        <legend>Сделки</legend>
        <label className="бектест-флаг">
          <input type="checkbox" checked={сделкиВкл} onChange={(e) => setСделкиВкл(e.target.checked)} />
          Считать вход и выход. Выключено — на экране только точность пробоя.
        </label>
        {сделкиВкл ? (
          <>
            <label>
              Тейк, %
              <input
                type="number"
                min={0.1}
                max={5}
                step={0.05}
                value={сделка.тейкПроцент}
                onChange={(e) => setСделка({ ...сделка, тейкПроцент: Number(e.target.value) })}
                onBlur={() => запомнитьСделку(сделка)}
              />
            </label>
            <label>
              Стоп, %
              <input
                type="number"
                min={0.05}
                max={3}
                step={0.05}
                value={сделка.стопПроцент}
                onChange={(e) => setСделка({ ...сделка, стопПроцент: Number(e.target.value) })}
                onBlur={() => запомнитьСделку(сделка)}
              />
            </label>
            <label>
              Лимитка ждёт, свечей
              <input
                type="number"
                min={1}
                max={30}
                step={1}
                value={сделка.ожидание}
                onChange={(e) => setСделка({ ...сделка, ожидание: Number(e.target.value) })}
                onBlur={() => запомнитьСделку(сделка)}
              />
            </label>
            <label>
              Отступ лимитки, %
              <input
                type="number"
                min={0}
                max={1}
                step={0.01}
                value={сделка.отступПроцент}
                onChange={(e) => setСделка({ ...сделка, отступПроцент: Number(e.target.value) })}
                onBlur={() => запомнитьСделку(сделка)}
              />
            </label>
            <label>
              Где лимитка
              <select
                value={сделка.где}
                onChange={(e) => запомнитьСделку({ ...сделка, где: e.target.value === "край" ? "край" : "закрытие" })}
              >
                <option value="закрытие">на закрытии пробоя</option>
                <option value="край">на крае уровня</option>
              </select>
            </label>
            <label>
              Макс свечей в сделке
              <input
                type="number"
                min={2}
                max={120}
                step={1}
                value={сделка.максСвечей}
                onChange={(e) => setСделка({ ...сделка, максСвечей: Number(e.target.value) })}
                onBlur={() => запомнитьСделку(сделка)}
              />
            </label>
            <label className="бектест-флаг">
              <input
                type="checkbox"
                checked={сделка.трейлинг}
                onChange={(e) => запомнитьСделку({ ...сделка, трейлинг: e.target.checked })}
              />
              Трейлинг-стоп
            </label>
            {сделка.трейлинг ? (
              <>
                <label>
                  Трейлинг со старта, %
                  <input
                    type="number"
                    min={0.1}
                    max={3}
                    step={0.05}
                    value={сделка.трейлингСтарт}
                    onChange={(e) => setСделка({ ...сделка, трейлингСтарт: Number(e.target.value) })}
                    onBlur={() => запомнитьСделку(сделка)}
                  />
                </label>
                <label>
                  Трейлинг отстаёт, %
                  <input
                    type="number"
                    min={0.05}
                    max={2}
                    step={0.05}
                    value={сделка.трейлингПроцент}
                    onChange={(e) => setСделка({ ...сделка, трейлингПроцент: Number(e.target.value) })}
                    onBlur={() => запомнитьСделку(сделка)}
                  />
                </label>
              </>
            ) : null}
            <p className="бектест-комиссия">
              Вход лимиткой, тейк лимиткой: комиссия maker 0.02% + 0.02%. Стоп и выход по времени — стоп-маркет, taker 0.05%.
            </p>
          </>
        ) : null}
      </fieldset>

      {ошибка ? <p className="бектест-ошибка">{ошибка}</p> : null}

      {вид === "топ" ? (
        <div className="бектест-топ">
          <article className="бектест-итог">
            <em>Топ 9 вместе</em>
            <b className={итогТопа.точность != null && итогТопа.точность >= 50 ? "text-emerald-400" : ""}>{процент(итогТопа.точность)}</b>
            <span>
              пробой {итогТопа.верных} из {итогТопа.пробоев}
              {сделкиВкл && топ.length
                ? ` · сделки ${процент(итогТопа.сделок ? (итогТопа.победСделок / итогТопа.сделок) * 100 : null)} · ${итогТопа.суммаПроцент >= 0 ? "+" : ""}${итогТопа.суммаПроцент.toFixed(2)}%`
                : ""}
              {` · ${итогТопа.лонгов} лонг · ${итогТопа.шортов} шорт`}
            </span>
          </article>
          <div className="бектест-монеты">
            {топ.length ? (
              топ.map((м) => (
                <button
                  key={м.символ}
                  type="button"
                  className="бектест-монета-карта"
                  data-выбран={м.символ === символ}
                  onClick={() => {
                    setСимвол(м.символ);
                    setВид("монета");
                  }}
                >
                  <strong>{м.символ.replace("-USDT", "")}</strong>
                  <b className={м.точность != null && м.точность >= 50 ? "text-emerald-400" : "text-amber-300"}>{м.ошибка ? "—" : процент(м.точность)}</b>
                  <span>
                    {м.ошибка ||
                      `${м.верных} / ${м.пробоев}${
                        сделкиВкл ? ` · сделки ${м.победСделок ?? 0}/${м.сделок ?? 0} · ${(м.суммаПроцент ?? 0) >= 0 ? "+" : ""}${(м.суммаПроцент ?? 0).toFixed(2)}%` : ""
                      }`}
                  </span>
                </button>
              ))
            ) : (
              <p className="бектест-подсказка">{грузимТоп ? прогрессТопа || "Считаю…" : "Нажмите «Прогнать топ 9» — разбор по каждой монете и общий итог."}</p>
            )}
          </div>
        </div>
      ) : null}

      {вид === "монета" ? (
        <>
          <div className="бектест-график">
            <div ref={холст} className="бектест-холст" />
            <div className="бектест-график-имя">{имяМонеты} · {таймфрейм}</div>
            {ответ && !грузим ? (
              <button type="button" className="бектест-весь" onClick={() => графикСсылка.current?.timeScale().fitContent()}>
                Весь график
              </button>
            ) : null}
            {грузим || !с ? <div className="бектест-пусто">{грузим ? `Загружаю свечи ${имяМонеты}…` : "Выберите монету"}</div> : null}
            {выбраннаяСделка ? (
              <aside className="бектест-разбор">
                <b>
                  №{выбраннаяСделка.номер} · {выбраннаяСделка.вверх ? "лонг" : "шорт"} · {времяТекста(выбраннаяСделка.время)}
                </b>
                <p>
                  Край {форматЦены(выбраннаяСделка.уровень)}, закрытие {форматЦены(выбраннаяСделка.цена)} — на{" "}
                  {выбраннаяСделка.уровень > 0 ? ((Math.abs(выбраннаяСделка.цена - выбраннаяСделка.уровень) / выбраннаяСделка.уровень) * 100).toFixed(2) : "0"}% за край.
                  В конфиге минимум {правило.отрывПроцент}%.
                </p>
                <p>Тело свечи {выбраннаяСделка.телоAtr.toFixed(2)} ATR. Порог конфига — {правило.телоAtr} ATR и {правило.телоПроцент}% цены.</p>
                <p className={выбраннаяСделка.верен ? "text-emerald-400" : "text-rose-300"}>
                  {выбраннаяСделка.верен
                    ? `Дальше края цена прошла ${выбраннаяСделка.ходПроцент.toFixed(2)}% за ${правило.ходОкно} свечей. Порог ${правило.ходПроцент}% — пробой подтверждён.`
                    : `Дальше края цена прошла ${выбраннаяСделка.ходПроцент.toFixed(2)}% и закрылась обратно раньше порога ${правило.ходПроцент}%. Это не пробой.`}
                </p>
                {сделкиВкл && сделкаПоВремени.get(выбраннаяСделка.время) ? (
                  <p>
                    {(() => {
                      const ряд = сделкаПоВремени.get(выбраннаяСделка.время)!;
                      if (ряд.итог === "невзята") return `Лимитка ${форматЦены(ряд.вход)} не исполнилась за ${сделка.ожидание} свечей.`;
                      const имя = ряд.итог === "тейк" ? "тейк лимиткой" : ряд.итог === "стоп" ? "стоп" : ряд.итог === "трейлинг" ? "трейлинг" : "выход по времени";
                      return `Сделка: вход ${форматЦены(ряд.вход)}, выход ${форматЦены(ряд.выход)} · ${имя} · ${ряд.pnl >= 0 ? "+" : ""}${ряд.pnl.toFixed(2)}% с комиссией.`;
                    })()}
                  </p>
                ) : null}
              </aside>
            ) : null}
          </div>
          {с ? (
            <div className="бектест-стат">
              <article>
                <em>Винрейт пробоя</em>
                <b className={с.точностьПробоя != null && с.точностьПробоя >= 50 ? "text-emerald-400" : "text-amber-300"}>{процент(с.точностьПробоя)}</b>
                <span>
                  {с.верныхПробоев} из {с.пробоев}
                </span>
              </article>
              <article>
                <em>Сделки</em>
                <b>{с.пробоев}</b>
                <span>
                  {с.лонгов} лонг · {с.шортов} шорт
                </span>
              </article>
              <article>
                <em>Свечи</em>
                <b>{с.свечей}</b>
                <span>{имяМонеты} на графике</span>
              </article>
              {сделкиВкл && разборСделок ? (
                <article>
                  <em>Винрейт сделок</em>
                  <b className={разборСделок.винрейт != null && разборСделок.винрейт >= 50 ? "text-emerald-400" : "text-amber-300"}>
                    {процент(разборСделок.винрейт)}
                  </b>
                  <span>
                    {разборСделок.побед} из {разборСделок.сделок} · лимиток мимо {разборСделок.невзятых}
                  </span>
                </article>
              ) : null}
              {сделкиВкл && разборСделок ? (
                <article>
                  <em>Сумма с комиссией</em>
                  <b className={разборСделок.суммаПроцент >= 0 ? "text-emerald-400" : "text-rose-300"}>
                    {разборСделок.суммаПроцент >= 0 ? "+" : ""}
                    {разборСделок.суммаПроцент.toFixed(2)}%
                  </b>
                  <span>
                    средняя {разборСделок.средняяПроцент >= 0 ? "+" : ""}
                    {разборСделок.средняяПроцент.toFixed(2)}% · тейк {разборСделок.тейков} · стоп {разборСделок.стопов}
                    {разборСделок.трейлингов ? ` · трейлинг ${разборСделок.трейлингов}` : ""} · время {разборСделок.поВремени}
                  </span>
                </article>
              ) : null}
              <p>{с.пояснение} Зелёная стрелка — цена ушла ещё на заданный процент. Красная — закрытие за край без этого хода.</p>
              {отчёт ? <p>{отчёт}</p> : null}
              {сделки.length ? (
                <div className="бектест-сделки">
                  <div className="бектест-сделки-шапка">
                    <b>Сделки {имяМонеты}</b>
                    <button type="button" onClick={() => void оптимизировать()} disabled={оптимизирую || !лишние.length}>
                      {оптимизирую ? "Подбираю порог…" : `Оптимизировать${лишние.length ? ` · лишних ${лишние.length}` : ""}`}
                    </button>
                  </div>
                  <p>Клик по сделке приближает график к этой свече. Галочка — сделка не пробой, для оптимизации.</p>
                  {сделки.map((сд) => (
                    <div
                      key={`${сд.время}-${сд.номер}`}
                      className={`бектест-сделка${лишние.includes(сд.время) ? " бектест-сделка-лишняя" : ""}${выбранная === сд.время ? " бектест-сделка-выбрана" : ""}`}
                      onClick={() => показатьСделку(сд.время)}
                    >
                      <input
                        type="checkbox"
                        checked={лишние.includes(сд.время)}
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) => setЛишние((было) => (e.target.checked ? [...было, сд.время] : было.filter((t) => t !== сд.время)))}
                      />
                      <span className={сд.верен ? "text-emerald-400" : "text-rose-300"}>№{сд.номер}</span>
                      <span>{сд.вверх ? "лонг" : "шорт"}</span>
                      <span>{времяТекста(сд.время)}</span>
                      <span>тело {сд.телоAtr.toFixed(2)} ATR</span>
                      <span>ход {сд.ходПроцент.toFixed(2)}%</span>
                      {сделкиВкл && сделкаПоВремени.get(сд.время) ? (
                        <span className={(сделкаПоВремени.get(сд.время)?.pnl ?? 0) > 0 ? "text-emerald-400" : "text-rose-300"}>
                          {сделкаПоВремени.get(сд.время)?.итог === "невзята"
                            ? "лимитка мимо"
                            : `${(сделкаПоВремени.get(сд.время)?.pnl ?? 0) >= 0 ? "+" : ""}${сделкаПоВремени.get(сд.время)?.pnl.toFixed(2)}%`}
                        </span>
                      ) : (
                        <span>{сд.верен ? `есть ${правило.ходПроцент}%` : `нет ${правило.ходПроцент}%`}</span>
                      )}
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}
        </>
      ) : null}
    </section>
  );
}
