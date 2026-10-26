"use client";

/** Бэктест моментума на часовых свечах BingX — тот же код, что у бота (ядро/моментум.ts). */
import { useEffect, useRef, useState } from "react";

type Ответ = {
  ошибка?: string;
  хеш: string;
  боевой: boolean;
  от: number;
  до: number;
  монет: number;
  метрики: { дней: number; доход: number; доходГод: number; шарп: number; просадка: number };
  кривая: { t: number; капитал: number }[];
  ребалансов: number;
  последние: { t: number; транш: number; лонг: string[]; шорт: string[] }[];
  остановлен: string;
  оборотСредний: number;
  конфиг: { моментум: Record<string, number> };
};

const ДНИ = [90, 180, 365];

function дата(t: number) {
  return new Date(t).toISOString().slice(0, 10);
}

export function БектестМоментума() {
  const [дней, setДней] = useState(365);
  const [ответ, setОтвет] = useState<Ответ | null>(null);
  const [грузим, setГрузим] = useState(false);
  const [ошибка, setОшибка] = useState("");
  const холст = useRef<HTMLDivElement | null>(null);

  async function прогнать(д = дней) {
    setГрузим(true);
    setОшибка("");
    try {
      const r = await fetch(`/api/backtest?стратегия=моментум&дней=${д}`, { cache: "no-store" });
      const json = (await r.json()) as Ответ;
      if (!r.ok || json.ошибка) throw new Error(json.ошибка || `HTTP ${r.status}`);
      setОтвет(json);
    } catch (e) {
      setОшибка(e instanceof Error ? e.message : "не посчиталось");
    } finally {
      setГрузим(false);
    }
  }

  useEffect(() => {
    void прогнать();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const узел = холст.current;
    if (!узел || !ответ) return;
    let chart: import("lightweight-charts").IChartApi | null = null;
    let снято = false;
    void (async () => {
      const { ColorType, LineSeries, createChart } = await import("lightweight-charts");
      if (снято) return;
      chart = createChart(узел, {
        autoSize: true,
        layout: { background: { type: ColorType.Solid, color: "transparent" }, textColor: "#9aa6b2", fontSize: 12, attributionLogo: false },
        grid: { vertLines: { color: "rgba(255,255,255,0.04)" }, horzLines: { color: "rgba(255,255,255,0.04)" } },
        rightPriceScale: { borderVisible: false },
        timeScale: { borderVisible: false },
      });
      const линия = chart.addSeries(LineSeries, { color: "#3dd68c", lineWidth: 2 });
      линия.setData(ответ.кривая.map((т) => ({ time: (т.t / 1000) as import("lightweight-charts").UTCTimestamp, value: т.капитал })));
      chart.timeScale().fitContent();
    })();
    return () => {
      снято = true;
      chart?.remove();
    };
  }, [ответ]);

  const м = ответ?.метрики;
  const месяцы: [string, number][] = [];
  if (ответ) {
    const карта = new Map<string, number>();
    for (let i = 1; i < ответ.кривая.length; i += 1) {
      const к = дата(ответ.кривая[i].t).slice(0, 7);
      карта.set(к, (карта.get(к) ?? 1) * (ответ.кривая[i].капитал / ответ.кривая[i - 1].капитал));
    }
    for (const [к, v] of карта) месяцы.push([к, v - 1]);
  }

  return (
    <>
      <div className="бектест-форма">
        <div className="бектест-тф">
          Период
          <div>
            {ДНИ.map((д) => (
              <button
                key={д}
                type="button"
                data-on={д === дней ? "true" : "false"}
                onClick={() => {
                  setДней(д);
                  void прогнать(д);
                }}
              >
                {д} дн
              </button>
            ))}
          </div>
        </div>
        <button type="button" className="бектест-пуск" disabled={грузим} onClick={() => void прогнать()}>
          {грузим ? "Считаю…" : "Пересчитать"}
        </button>
      </div>
      {ошибка ? <p className="бектест-ошибка">{ошибка}</p> : null}
      {ответ && м ? (
        <div className="бектест-стат">
          <article className="бектест-итог">
            <em>
              Моментум · {ответ.монет} монет BingX · {дата(ответ.от)} → {дата(ответ.до)} · конфиг {ответ.хеш}
            </em>
            <b style={{ color: м.доход >= 0 ? "#86efac" : "#fca5a5" }}>
              {м.доход >= 0 ? "+" : ""}
              {(м.доход * 100).toFixed(1)}%
            </b>
            <span>
              годовых {(м.доходГод * 100).toFixed(0)}% · шарп {м.шарп.toFixed(2)} · макс. просадка {(м.просадка * 100).toFixed(1)}% · ребалансов {ответ.ребалансов}
              {ответ.остановлен ? ` · остановлен: ${ответ.остановлен}` : ""}
            </span>
            <span>
              лонг {ответ.конфиг.моментум.k} лучших и шорт {ответ.конфиг.моментум.k} худших за {ответ.конфиг.моментум.окноДней} дн среди {ответ.конфиг.моментум.монет} крупнейших ·{" "}
              {ответ.конфиг.моментум.транши} частей капитала · комиссия {(ответ.конфиг.моментум.комиссия * 100).toFixed(2)}% на оборот
            </span>
          </article>
          <div className="бектест-монеты">
            {месяцы.map(([к, v]) => (
              <div key={к} className="бектест-монета-карта">
                <strong>{к}</strong>
                <b style={{ color: v >= 0 ? "#86efac" : "#fca5a5" }}>
                  {v >= 0 ? "+" : ""}
                  {(v * 100).toFixed(1)}%
                </b>
              </div>
            ))}
          </div>
        </div>
      ) : null}
      <div className="бектест-график">
        <div ref={холст} className="бектест-холст" />
        <div className="бектест-график-имя">Капитал, USDT (старт {ответ?.конфиг.моментум.стартБаланс ?? 100})</div>
        {грузим && !ответ ? <div className="бектест-пусто">Считаю…</div> : null}
      </div>
      <div className="бектест-сделки">
        <div className="бектест-сделки-шапка">
          <b>Последние ребалансы</b>
        </div>
        {(ответ?.последние ?? []).map((р) => (
          <div key={`${р.t}-${р.транш}`} className="бектест-сделка">
            {new Date(р.t).toISOString().slice(0, 16).replace("T", " ")} UTC · часть {р.транш} · лонг {р.лонг.map((с) => с.replace("-USDT", "")).join(", ")} · шорт{" "}
            {р.шорт.map((с) => с.replace("-USDT", "")).join(", ")}
          </div>
        ))}
      </div>
    </>
  );
}
