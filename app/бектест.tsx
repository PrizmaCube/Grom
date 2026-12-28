"use client";

/**
 * Бэктест стратегии «пробой». Считает сервер (/api/backtest) тем же ядром и тем же стратегия.json,
 * что и бот. Главное — точность определения пробоя: доля пробоев, после которых цена прошла цель
 * (по умолчанию +1%) раньше, чем закрылась обратно за уровнем. Отдельно — сделки лимитками.
 */
import { useEffect, useMemo, useRef, useState } from "react";
type Пункт = { символ: string };
type Бар = { t: number; o: number; h: number; l: number; c: number; v: number };
type Разметка = { верен: boolean; итог: "цель" | "возврат" | "время"; баров: number; лучшийПроцент: number; худшийПроцент: number; полный: boolean; исполнен?: boolean };
type Сигнал = {
  t: number;
  символ: string;
  вверх: boolean;
  уровень: number;
  касания: number;
  закрытие: number;
  /** У подтверждённого пробоя (вход "лимит"). */
  телоAtr?: number;
  отрывПроцент?: number;
  /** У сетапа поджатия (вход "стоп"). */
  сетап?: boolean;
  доУровняПроцент?: number;
  глубинаAtr?: number;
  линия: { t0: number; p0: number; t1: number; p1: number };
  отказ?: string;
  разметка: Разметка;
};
type Точность = { пробоев: number; полных: number; верных: number; точность: number | null; возвратов: number; поВремени: number; медианаБаровДоЦели: number | null };
type ИтогСделок = {
  сигналов: number;
  лимиток: number;
  исполнено: number;
  невзято: number;
  сделок: number;
  побед: number;
  винрейт: number | null;
  профитФактор: number;
  rr: number;
  pnl: number;
  pnlПроцент: number;
  просадка: number;
  тейков: number;
  стопов: number;
  поВремени: number;
  баланс: number;
};
type Запись = { t: number; символ: string; событие: string; [поле: string]: unknown };
type Ответ = {
  ошибка?: string;
  конфиг: { разметка: { цельПроцент: number; от: string; горизонтБаров: number } };
  боевой: boolean;
  от: number;
  до: number;
  дней: number;
  символы: string[];
  хеш: string;
  точность: Точность & { вверх: Точность; вниз: Точность };
  сделки: ИтогСделок;
  сигналы: Сигнал[];
  журнал: Запись[];
  график: { символ: string; бары: Бар[] };
  ошибки: string[];
};

const ДНИ = [1, 3, 7, 14, 30];
const КЛЮЧ_ПРАВКИ = "бектест-правка";

function процент(x: number | null | undefined, знаков = 1): string {
  return x == null || !Number.isFinite(x) ? "—" : `${x.toFixed(знаков)}%`;
}

function время(t: number): string {
  const д = new Date(t + 5 * 3600_000);
  const п = (n: number) => String(n).padStart(2, "0");
  return `${п(д.getUTCDate())}.${п(д.getUTCMonth() + 1)} ${п(д.getUTCHours())}:${п(д.getUTCMinutes())}`;
}

function сек(t: number) {
  return Math.floor(t / 1000) as import("lightweight-charts").UTCTimestamp;
}

function КартаТочности({ имя, т }: { имя: string; т: Точность }) {
  return (
    <article>
      <em>{имя}</em>
      <b>{процент(т.точность)}</b>
      <span>
        верных {т.верных} из {т.полных}
        {т.пробоев > т.полных ? ` (+${т.пробоев - т.полных} без итога)` : ""}
      </span>
      <span>
        возврат {т.возвратов} · не успели {т.поВремени}
        {т.медианаБаровДоЦели != null ? ` · до цели ~${т.медианаБаровДоЦели} мин` : ""}
      </span>
    </article>
  );
}

export function Бектест({ каталог, onЗакрыть }: { каталог: Пункт[]; onЗакрыть: () => void }) {
  return (
    <section className="бектест">
      <header className="бектест-шапка">
        <div>
          <p className="бектест-надпись">Бэктест на ядре бота</p>
          <h1>Точность пробоя уровня</h1>
        </div>
        <div className="бектест-чипы">
          <button type="button" className="бектест-закрыть" onClick={onЗакрыть}>
            Закрыть
          </button>
        </div>
      </header>
      <БектестПробоя каталог={каталог} />
    </section>
  );
}

function БектестПробоя({ каталог }: { каталог: Пункт[] }) {
  const [дней, setДней] = useState(7);
  const [график, setГрафик] = useState("");
  const [правка, setПравка] = useState(() => {
    try {
      return window.localStorage.getItem(КЛЮЧ_ПРАВКИ) ?? "";
    } catch {
      return "";
    }
  });
  const [ответ, setОтвет] = useState<Ответ | null>(null);
  const [грузим, setГрузим] = useState(false);
  const [ошибка, setОшибка] = useState("");
  const [выбран, setВыбран] = useState<number | null>(null);
  const холст = useRef<HTMLDivElement | null>(null);
  const графикСсылка = useRef<import("lightweight-charts").IChartApi | null>(null);

  async function прогнать(символГрафика = график) {
    setГрузим(true);
    setОшибка("");
    try {
      const п = new URLSearchParams({ дней: String(дней) });
      if (символГрафика) п.set("график", символГрафика);
      if (правка.trim()) п.set("правка", правка.trim());
      const r = await fetch(`/api/backtest?${п}`, { cache: "no-store" });
      const json = (await r.json()) as Ответ;
      if (!r.ok || json.ошибка) throw new Error(json.ошибка || `HTTP ${r.status}`);
      setОтвет(json);
      setГрафик(json.график.символ);
      setВыбран(null);
    } catch (e) {
      setОшибка(e instanceof Error ? e.message : "Бэктест не посчитался");
    } finally {
      setГрузим(false);
    }
  }

  useEffect(() => {
    void прогнать();
    // Первый прогон — боевой конфиг на топе за неделю.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem(КЛЮЧ_ПРАВКИ, правка);
    } catch {
      /* без памяти */
    }
  }, [правка]);

  const сигналыГрафика = useMemo(() => (ответ?.сигналы ?? []).filter((с) => с.символ === ответ?.график.символ), [ответ]);
  const поМонетам = useMemo(() => {
    const карта = new Map<string, { пробоев: number; полных: number; верных: number }>();
    for (const с of ответ?.сигналы ?? []) {
      const р = карта.get(с.символ) ?? { пробоев: 0, полных: 0, верных: 0 };
      р.пробоев += 1;
      if (с.разметка.полный) р.полных += 1;
      if (с.разметка.полный && с.разметка.верен) р.верных += 1;
      карта.set(с.символ, р);
    }
    return (ответ?.символы ?? []).map((символ) => ({ символ, ...(карта.get(символ) ?? { пробоев: 0, полных: 0, верных: 0 }) }));
  }, [ответ]);

  useEffect(() => {
    const узел = холст.current;
    if (!узел || !ответ) return;
    let снято = false;
    let chart: import("lightweight-charts").IChartApi | null = null;
    void (async () => {
      const { CandlestickSeries, ColorType, LineSeries, LineStyle, createChart, createSeriesMarkers } = await import("lightweight-charts");
      if (снято) return;
      chart = createChart(узел, {
        autoSize: true,
        layout: { background: { type: ColorType.Solid, color: "transparent" }, textColor: "#9aa6b2", fontSize: 12, attributionLogo: false },
        grid: { vertLines: { color: "rgba(255,255,255,0.04)" }, horzLines: { color: "rgba(255,255,255,0.04)" } },
        rightPriceScale: { borderVisible: false },
        timeScale: {
          borderVisible: false,
          timeVisible: true,
          secondsVisible: false,
          tickMarkFormatter: (t: unknown) => время(Number(t) * 1000).slice(6),
        },
        localization: { timeFormatter: (t: unknown) => время(Number(t) * 1000) },
      });
      графикСсылка.current = chart;
      const свечи = chart.addSeries(CandlestickSeries, {
        upColor: "#3dd68c",
        downColor: "#ff5d73",
        borderUpColor: "#3dd68c",
        borderDownColor: "#ff5d73",
        wickUpColor: "#3dd68c",
        wickDownColor: "#ff5d73",
      });
      свечи.setData(ответ.график.бары.map((б) => ({ time: сек(б.t), open: б.o, high: б.h, low: б.l, close: б.c })));
      type Отметка = {
        time: import("lightweight-charts").UTCTimestamp;
        position: "belowBar" | "aboveBar" | "inBar";
        shape: "arrowUp" | "arrowDown" | "circle" | "square";
        color: string;
        text: string;
      };
      const отметки: Отметка[] = сигналыГрафика.map((с) => ({
        time: сек(с.t),
        position: с.вверх ? "belowBar" : "aboveBar",
        shape: с.вверх ? "arrowUp" : "arrowDown",
        color: !с.разметка.полный ? "#facc15" : с.разметка.верен ? "#86efac" : с.разметка.итог === "возврат" ? "#fca5a5" : "#94a3b8",
        text: String(с.касания),
      }));
      for (const з of ответ.журнал) {
        if (з.событие === "вход") отметки.push({ time: сек(з.t), position: "inBar", shape: "circle", color: "#60a5fa", text: "вход" });
        if (з.событие === "выход") отметки.push({ time: сек(з.t), position: "inBar", shape: "square", color: Number(з.pnl) > 0 ? "#86efac" : "#fca5a5", text: String(з.причина ?? "") });
      }
      отметки.sort((а, б) => а.time - б.time);
      createSeriesMarkers(свечи, отметки);
      const с = сигналыГрафика.find((x) => x.t === выбран);
      if (с) {
        const линия = chart.addSeries(LineSeries, { color: "#7dd3fc", lineWidth: 2, priceLineVisible: false, lastValueVisible: false });
        const конец = с.t + ответ.конфиг.разметка.горизонтБаров * 60_000;
        линия.setData([
          { time: сек(с.линия.t0), value: с.уровень },
          { time: сек(конец), value: с.уровень },
        ]);
        if (с.сетап) {
          // У сетапа цель и стоп — из его ордера: лимитка-событие с тем же временем.
          const ордер = ответ.журнал.find((з) => з.событие === "лимитка" && з.символ === с.символ && з.t === с.t);
          if (ордер) {
            свечи.createPriceLine({ price: Number(ордер.цена), color: "#60a5fa", lineStyle: LineStyle.Dashed, lineWidth: 1, axisLabelVisible: true, title: "вход" });
            свечи.createPriceLine({ price: Number(ордер.tp), color: "#86efac", lineStyle: LineStyle.Dashed, lineWidth: 1, axisLabelVisible: true, title: "тейк" });
            свечи.createPriceLine({ price: Number(ордер.sl), color: "#fca5a5", lineStyle: LineStyle.Dashed, lineWidth: 1, axisLabelVisible: true, title: "стоп" });
          }
        } else {
          const база = ответ.конфиг.разметка.от === "уровень" ? с.уровень : с.закрытие;
          const цель = с.вверх ? база * (1 + ответ.конфиг.разметка.цельПроцент / 100) : база * (1 - ответ.конфиг.разметка.цельПроцент / 100);
          свечи.createPriceLine({ price: цель, color: "#86efac", lineStyle: LineStyle.Dashed, lineWidth: 1, axisLabelVisible: true, title: "цель" });
        }
        chart.timeScale().setVisibleRange({ from: сек(с.линия.t0 - 20 * 60_000), to: сек(конец + 10 * 60_000) });
      } else {
        chart.timeScale().fitContent();
      }
    })();
    return () => {
      снято = true;
      chart?.remove();
      графикСсылка.current = null;
    };
  }, [ответ, сигналыГрафика, выбран]);

  const т = ответ?.точность;
  const сд = ответ?.сделки;
  const монеты = ответ?.символы.length ? ответ.символы : график ? [график] : [];
  void каталог;

  return (
    <>
      <p className="бектест-надпись">
        Верный пробой — цена прошла {ответ?.конфиг.разметка.цельПроцент ?? 1}% от закрытия раньше, чем закрылась обратно за уровнем
        (не дольше {ответ?.конфиг.разметка.горизонтБаров ?? 60} мин).{ответ ? ` Конфиг ${ответ.хеш}, ${время(ответ.от)} — ${время(ответ.до)}.` : ""}
      </p>
      <div className="бектест-форма">
        <div className="бектест-тф">
          Период
          <div>
            {ДНИ.map((д) => (
              <button key={д} type="button" data-on={д === дней ? "true" : "false"} onClick={() => setДней(д)}>
                {д} дн
              </button>
            ))}
          </div>
        </div>
        <label className="бектест-монета">
          График
          <select
            value={график}
            onChange={(e) => {
              setГрафик(e.target.value);
              void прогнать(e.target.value);
            }}
          >
            {!монеты.length ? <option value="">топ-9…</option> : null}
            {монеты.map((с) => (
              <option key={с} value={с}>
                {с.replace("-USDT", "")}
              </option>
            ))}
          </select>
        </label>
        <button type="button" className="бектест-пуск" disabled={грузим} onClick={() => void прогнать()}>
          {грузим ? "Считаю…" : "Прогнать топ"}
        </button>
      </div>

      <fieldset className="бектест-правило">
        <legend>Правка конфига для исследования (пусто — ровно стратегия.json, как у бота)</legend>
        <label className="бектест-флаг" style={{ flexDirection: "column", alignItems: "stretch", width: "100%" }}>
          <textarea
            rows={3}
            spellCheck={false}
            placeholder='{"пробой": {"минТелоAtr": 1}, "уровни": {"минКасаний": 3}}'
            value={правка}
            onChange={(e) => setПравка(e.target.value)}
            style={{ width: "100%", fontFamily: "monospace", background: "#0d141b", color: "#e7eef6", border: "1px solid #243140", borderRadius: 8, padding: 8 }}
          />
        </label>
      </fieldset>

      {ошибка ? <p className="бектест-ошибка">{ошибка}</p> : null}
      {ответ?.ошибки.length ? <p className="бектест-ошибка">{ответ.ошибки.join(" · ")}</p> : null}

      {т ? (
        <div className="бектест-стат">
          <article className="бектест-итог">
            <em>Все пробои · {ответ!.символы.length} монет</em>
            <b>{процент(т.точность)}</b>
            <span>
              верных {т.верных} из {т.полных} · возврат за уровень {т.возвратов} · не дошли за горизонт {т.поВремени}
            </span>
          </article>
          <КартаТочности имя="Вверх" т={т.вверх} />
          <КартаТочности имя="Вниз" т={т.вниз} />
          {сд ? (
            <article>
              <em>Сделки лимитками (тот же симулятор, что demo)</em>
              <b style={{ color: сд.pnl >= 0 ? "#86efac" : "#fca5a5" }}>{сд.pnl >= 0 ? "+" : ""}{сд.pnl.toFixed(2)} USDT</b>
              <span>
                {сд.сделок} сделок · профит-фактор {Number.isFinite(сд.профитФактор) ? сд.профитФактор.toFixed(2) : "∞"} · RR {сд.rr.toFixed(2)} · {сд.pnlПроцент.toFixed(2)}% · просадка {сд.просадка.toFixed(2)}
              </span>
              <span>
                тейк {сд.тейков} · стоп {сд.стопов} · время {сд.поВремени} · лимиток {сд.лимиток}, не исполнилось {сд.невзято}
              </span>
            </article>
          ) : null}
          <div className="бектест-монеты">
            {поМонетам.map((м) => (
              <button
                key={м.символ}
                type="button"
                className="бектест-монета-карта"
                data-выбран={м.символ === ответ?.график.символ ? "true" : "false"}
                onClick={() => {
                  setГрафик(м.символ);
                  void прогнать(м.символ);
                }}
              >
                <strong>{м.символ.replace("-USDT", "")}</strong>
                <b>{процент(м.полных ? (м.верных / м.полных) * 100 : null, 0)}</b>
                <span>
                  {м.верных}/{м.полных} · пробоев {м.пробоев}
                </span>
              </button>
            ))}
          </div>
        </div>
      ) : null}

      <div className="бектест-график">
        <div ref={холст} className="бектест-холст" />
        <div className="бектест-график-имя">
          {(ответ?.график.символ ?? "").replace("-USDT", "")} · 1m · цифра — касаний уровня · зелёный — верный, красный — возврат, серый — не успел
        </div>
        <button type="button" className="бектест-весь" onClick={() => { setВыбран(null); графикСсылка.current?.timeScale().fitContent(); }}>
          Весь период
        </button>
        {грузим && !ответ ? <div className="бектест-пусто">Загружаю свечи и считаю…</div> : null}
      </div>

      <div className="бектест-сделки">
        <div className="бектест-сделки-шапка">
          <b>Пробои {(ответ?.график.символ ?? "").replace("-USDT", "")}: {сигналыГрафика.length}</b>
        </div>
        {сигналыГрафика.map((с) => (
          <button
            key={с.t}
            type="button"
            className={`бектест-сделка${с.t === выбран ? " бектест-сделка-выбрана" : ""}`}
            onClick={() => setВыбран(с.t)}
          >
            {время(с.t)} · {с.вверх ? "↑" : "↓"} уровень {с.касания} кас. ·{" "}
            {с.сетап
              ? `поджатие: до уровня ${(с.доУровняПроцент ?? 0).toFixed(2)}%, глубина ${(с.глубинаAtr ?? 0).toFixed(1)} ATR${с.разметка.исполнен === false ? " · вход не сработал" : ""}`
              : `за уровнем ${(с.отрывПроцент ?? 0).toFixed(2)}% · тело ${(с.телоAtr ?? 0).toFixed(1)} ATR`}{" "}
            ·{" "}
            <b style={{ color: !с.разметка.полный ? "#facc15" : с.разметка.верен ? "#86efac" : "#fca5a5" }}>
              {с.разметка.полный ? (с.разметка.итог === "цель" ? `цель за ${с.разметка.баров} мин` : с.разметка.итог === "возврат" ? `возврат за ${с.разметка.баров} мин` : "не дошла") : "нет истории"}
            </b>{" "}
            · лучший {с.разметка.лучшийПроцент.toFixed(2)}% · худший {с.разметка.худшийПроцент.toFixed(2)}%
            {с.отказ ? ` · без сделки: ${с.отказ}` : ""}
          </button>
        ))}
      </div>
    </>
  );
}
