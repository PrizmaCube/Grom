"use client";

/** Панель серверного бота стратегии: режим, счёт demo/live, лимитки, позиции, журнал. */
import { useState } from "react";

type План = { id: string; символ: string; лонг: boolean; цена: number; sl: number; tp: number; колво: number; создан: number; истекает: number };
type Позиция = { id: string; символ: string; лонг: boolean; колво: number; вход: number; sl: number; tp: number; открыта: number };
type Сделка = { id: string; символ: string; лонг: boolean; вход: number; выход: number; закрыта: number; причина: string; pnl: number };
type Монета = { план: План | null; позиция: Позиция | null; паузаДо: number; последний: number };
type Состояние = { хеш: string; старт: number; баланс: number; монеты: Record<string, Монета>; сделки: Сделка[] };
type Запись = { t: number; символ: string; событие: string; режим?: string; [поле: string]: unknown };

export type СнимокБота = {
  стратегия?: "моментум" | "пробой";
  моментум?: { капитал: number; старт: number; пик: number; позиции: Record<string, number>; цены: Record<string, number>; остановлен: string } | null;
  режим: "выкл" | "demo" | "live";
  авария: string;
  хеш: string;
  монеты: string[];
  последняяМинута: number;
  ошибка: string;
  demo: Состояние | null;
  live: Состояние | null;
  состояние: Состояние | null;
  журнал: Запись[];
};

export type СтатусМонеты = { текст: string; тон: "тихо" | "подход" | "пробой"; подсказка: string };

function цена(x: number): string {
  if (!(x > 0)) return "—";
  return x >= 100 ? x.toFixed(2) : x >= 1 ? x.toFixed(4) : x.toPrecision(5);
}

function часы(t: number): string {
  const д = new Date(t + 5 * 3600_000);
  return `${String(д.getUTCHours()).padStart(2, "0")}:${String(д.getUTCMinutes()).padStart(2, "0")}`;
}

/** Строка под шапкой карточки: что бот делает с монетой сейчас или что видел последним. */
export function статусМонеты(снимок: СнимокБота | null, символ: string): СтатусМонеты | null {
  if (!снимок || снимок.режим === "выкл") return null;
  if (снимок.стратегия === "моментум") {
    const q = снимок.моментум?.позиции[символ] ?? 0;
    if (!q) return null;
    const цена_ = снимок.моментум?.цены[символ] ?? 0;
    return {
      текст: `бот ${снимок.режим}: моментум ${q > 0 ? "↑ LONG" : "↓ SHORT"} ${Math.abs(q).toPrecision(4)} (${(Math.abs(q) * цена_).toFixed(1)} USDT)`,
      тон: "пробой",
      подсказка: "портфель моментума: лонг лидеров и шорт аутсайдеров за окно дней",
    };
  }
  const м = снимок.состояние?.монеты[символ];
  const р = снимок.режим;
  if (м?.позиция) {
    const п = м.позиция;
    return { текст: `бот ${р}: ${п.лонг ? "↑ LONG" : "↓ SHORT"} от ${цена(п.вход)} · SL ${цена(п.sl)} · TP ${цена(п.tp)}`, тон: "пробой", подсказка: п.id };
  }
  if (м?.план) {
    const п = м.план;
    return {
      текст: `бот ${р}: лимитка ${п.лонг ? "↑" : "↓"} ${цена(п.цена)} до ${часы(п.истекает + 60_000)} · SL ${цена(п.sl)} · TP ${цена(п.tp)}`,
      тон: "подход",
      подсказка: п.id,
    };
  }
  const сигнал = [...снимок.журнал].reverse().find((з) => з.символ === символ && з.событие === "сигнал");
  if (сигнал && Date.now() - сигнал.t < 30 * 60_000) {
    return {
      текст: `бот: пробой ${сигнал.вверх ? "↑" : "↓"} ${String(сигнал.тип)} ${часы(сигнал.t)}${сигнал.отказ ? ` · без входа: ${String(сигнал.отказ)}` : ""}`,
      тон: "тихо",
      подсказка: JSON.stringify(сигнал),
    };
  }
  return null;
}

function описание(з: Запись): string {
  const имя = з.символ ? з.символ.replace("-USDT", "") : "";
  switch (з.событие) {
    case "сигнал":
      return `${имя} пробой ${з.вверх ? "↑" : "↓"} ${з.тип} (${з.касания} кас.)${з.отказ ? ` — ${з.отказ}` : ""}`;
    case "лимитка":
      return `${имя} лимитка ${з.лонг ? "LONG" : "SHORT"} ${цена(Number(з.цена))}`;
    case "лимитка_снята":
      return `${имя} лимитка снята: ${з.причина}`;
    case "вход":
      return `${имя} вход ${цена(Number(з.цена))}`;
    case "ребаланс":
      return `часть ${з.транш}: лонг ${(з.лонг as string[]).map((x) => x.replace("-USDT", "")).join(",")} · шорт ${(з.шорт as string[]).map((x) => x.replace("-USDT", "")).join(",")}`;
    case "ордер":
      return `${имя} ордер ${Number(з.изменение) > 0 ? "+" : ""}${з.изменение}`;
    case "выход":
      return `${имя} выход ${з.причина} ${Number(з.pnl) >= 0 ? "+" : ""}${Number(з.pnl).toFixed(3)}`;
    default:
      return `${имя} ${з.событие}${з.ошибка ? `: ${з.ошибка}` : з.причина ? `: ${з.причина}` : ""}`;
  }
}

export function ПанельБота({ снимок, onСнимок }: { снимок: СнимокБота | null; onСнимок: (с: СнимокБота) => void }) {
  const [открыт, setОткрыт] = useState(false);
  const [ошибка, setОшибка] = useState("");

  async function режим(значение: СнимокБота["режим"]) {
    setОшибка("");
    if (значение === "live" && !window.confirm("Бот начнёт ставить реальные ордера на BingX по стратегии. Включить live?")) return;
    const r = await fetch("/api/bot", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ режим: значение, подтверждение: значение === "live" ? "LIVE" : undefined }),
    });
    const json = await r.json();
    if (!r.ok) setОшибка(json.ошибка || "не переключился");
    else onСнимок(json as СнимокБота);
  }

  async function сбросDemo() {
    if (!window.confirm("Сбросить demo-счёт бота к стартовому балансу?")) return;
    await fetch("/api/bot", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ действие: "сброс-demo" }) });
  }

  const с = снимок?.стратегия === "моментум" ? null : снимок?.состояние;
  const мом = снимок?.стратегия === "моментум" ? снимок.моментум : null;
  const pnl = с ? с.сделки.reduce((сумма, сд) => сумма + сд.pnl, 0) : 0;
  const побед = с ? с.сделки.filter((сд) => сд.pnl > 0).length : 0;
  const активные = с ? Object.entries(с.монеты).filter(([, м]) => м.план || м.позиция) : [];
  const подпись = !снимок ? "бот …" : снимок.авария ? "бот ⚠" : `бот ${снимок.режим}`;

  return (
    <div style={{ position: "relative" }}>
      <button
        type="button"
        className="терминал-кнопка шапка-авто"
        data-on={снимок && снимок.режим !== "выкл" ? "true" : "false"}
        title={снимок?.ошибка || снимок?.авария || "Серверный бот стратегии «пробой»"}
        onClick={() => setОткрыт((x) => !x)}
      >
        {подпись}
      </button>
      {открыт ? (
        <div
          style={{
            position: "absolute",
            right: 0,
            top: "calc(100% + 6px)",
            zIndex: 50,
            width: 380,
            maxWidth: "calc(100vw - 32px)",
            maxHeight: "70vh",
            overflow: "auto",
            padding: 12,
            borderRadius: 12,
            border: "1px solid #243140",
            background: "#0d141b",
            color: "#e7eef6",
            fontSize: 12,
            display: "flex",
            flexDirection: "column",
            gap: 8,
          }}
        >
          <div style={{ display: "flex", gap: 6 }}>
            {(["выкл", "demo", "live"] as const).map((р) => (
              <button
                key={р}
                type="button"
                className="терминал-кнопка"
                data-on={снимок?.режим === р ? "true" : "false"}
                style={снимок?.режим === р ? { borderColor: р === "live" ? "#b91c1c" : "#166534", color: р === "live" ? "#fca5a5" : "#86efac" } : undefined}
                onClick={() => void режим(р)}
              >
                {р}
              </button>
            ))}
            {снимок?.режим === "demo" ? (
              <button type="button" className="терминал-кнопка" onClick={() => void сбросDemo()}>
                сброс demo
              </button>
            ) : null}
          </div>
          {ошибка ? <div style={{ color: "#fca5a5" }}>{ошибка}</div> : null}
          {снимок?.авария ? <div style={{ color: "#fca5a5" }}>Авария: {снимок.авария}</div> : null}
          {снимок?.ошибка ? <div style={{ color: "#fcd34d" }}>{снимок.ошибка}</div> : null}
          <div style={{ color: "#8b98a6" }}>
            Стратегия: {снимок?.стратегия ?? "—"}. demo — тот же симулятор, что в бэктесте; live — те же решения, ордера на BingX. Конфиг {снимок?.хеш}.
            {снимок?.последняяМинута ? ` Последняя минута ${часы(снимок.последняяМинута)}.` : ""}
          </div>
          <div>Монеты: {(снимок?.монеты ?? []).map((м) => м.replace("-USDT", "")).join(", ") || "—"}</div>
          {с ? (
            <div>
              Баланс <b>{с.баланс.toFixed(2)}</b> (старт {с.старт.toFixed(2)}) · сделок {с.сделки.length} · винрейт{" "}
              {с.сделки.length ? `${Math.round((побед / с.сделки.length) * 100)}%` : "—"} ·{" "}
              <b style={{ color: pnl >= 0 ? "#86efac" : "#fca5a5" }}>
                {pnl >= 0 ? "+" : ""}
                {pnl.toFixed(2)}
              </b>
            </div>
          ) : null}
          {мом ? (
            <div>
              Моментум · капитал <b>{мом.капитал.toFixed(2)}</b> (старт {мом.старт.toFixed(2)}, пик {мом.пик.toFixed(2)}) ·{" "}
              <b style={{ color: мом.капитал >= мом.старт ? "#86efac" : "#fca5a5" }}>
                {((мом.капитал / мом.старт - 1) * 100).toFixed(2)}%
              </b>
              {мом.остановлен ? <div style={{ color: "#fca5a5" }}>остановлен: {мом.остановлен}</div> : null}
              <div style={{ marginTop: 4 }}>
                {Object.entries(мом.позиции)
                  .filter(([, q]) => q)
                  .sort((а, б) => б[1] * (мом.цены[б[0]] ?? 0) - а[1] * (мом.цены[а[0]] ?? 0))
                  .map(([символ, q]) => (
                    <span key={символ} style={{ marginRight: 8, color: q > 0 ? "#86efac" : "#fca5a5" }}>
                      {символ.replace("-USDT", "")} {q > 0 ? "↑" : "↓"}
                      {(Math.abs(q) * (мом.цены[символ] ?? 0)).toFixed(1)}
                    </span>
                  ))}
              </div>
            </div>
          ) : null}
          {активные.map(([символ, м]) => (
            <div key={символ}>
              {символ.replace("-USDT", "")}:{" "}
              {м.позиция
                ? `${м.позиция.лонг ? "LONG" : "SHORT"} ${цена(м.позиция.вход)} · SL ${цена(м.позиция.sl)} · TP ${цена(м.позиция.tp)}`
                : м.план
                  ? `лимитка ${м.план.лонг ? "LONG" : "SHORT"} ${цена(м.план.цена)}`
                  : ""}
            </div>
          ))}
          <div style={{ borderTop: "1px solid #243140", paddingTop: 6, display: "flex", flexDirection: "column", gap: 2 }}>
            {[...(снимок?.журнал ?? [])]
              .reverse()
              .slice(0, 40)
              .map((з, i) => (
                <div key={i} style={{ color: з.событие === "выход" ? (Number(з.pnl) >= 0 ? "#86efac" : "#fca5a5") : "#c5d0db" }}>
                  {часы(з.t)} {описание(з)}
                </div>
              ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}
