"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { ЗакрытаяСделка, Отобранная, План, Сводка, СтатусБота } from "@/бот/учёт";

type Режим = "demo" | "live";

type Позиция = {
  символ: string;
  сторона: string;
  колво: number;
  средняя: number;
  pnl: number;
  плечо: number;
  план: План | null;
  свечей: number | null;
  открытаМс: number | null;
};

type Ордер = { id: string; символ: string; сторона: string; позиция: string; тип: string; цена: number; стоп: number; колво: number; статус: string };

type Данные = {
  режим: Режим;
  процесс: { работает: boolean; pid: number; запущен: number; желаемо: boolean; статус: СтатусБота | null; пульсСвежий: boolean };
  настройки: {
    параметры: { быстрая: number; медленная: number; стоп: number; цель: number; макс: number };
    риск: number;
    слотов: number;
    плечо: number;
    отбор: { монет: number; окноДней: number; порогT: number; минСделок: number; каждыеДней: number };
  };
  отбор: { время: number; монеты: Отобранная[] } | null;
  ждутИтога: { символ: string; сторона: string }[];
  сделки: ЗакрытаяСделка[];
  сводка: Сводка;
  журнал: Record<string, unknown>[];
  лог: string[];
  биржа: { позиции: Позиция[]; ордера: Ордер[]; баланс: { эквити: number; баланс: number; доступно: number; нереализовано: number } | null; ошибка?: string };
};

const КЛЮЧ_РЕЖИМА = "бот-режим";
const ОПРОС_МС = 12_000;

const врем = new Intl.DateTimeFormat("ru-RU", { timeZone: "Asia/Yekaterinburg", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
const форматВремени = (мс: number | null | undefined) => (мс ? врем.format(new Date(мс)) : "—");

function форматЦены(x: number): string {
  if (!Number.isFinite(x) || x === 0) return "—";
  const а = Math.abs(x);
  const знаков = а >= 1000 ? 2 : а >= 10 ? 3 : а >= 1 ? 4 : а >= 0.01 ? 5 : 7;
  return x.toFixed(знаков);
}

function форматPnl(x: number, знаков = 2): string {
  if (!Number.isFinite(x)) return "—";
  return `${x > 0 ? "+" : x < 0 ? "−" : ""}${Math.abs(x).toFixed(знаков)}`;
}

const классPnl = (x: number) => (x > 0 ? "бот-плюс" : x < 0 ? "бот-минус" : "");

function рольОрдера(о: Ордер): "вход" | "стоп" | "тейк" | "другое" {
  const т = о.тип.toUpperCase();
  if (т.includes("TAKE_PROFIT")) return "тейк";
  if (т.includes("STOP")) return "стоп";
  if (т === "LIMIT") return "вход";
  return "другое";
}

function Кривая({ точки }: { точки: { t: number; v: number }[] }) {
  if (точки.length < 2) return <div className="бот-пусто">Кривая появится после второй закрытой сделки</div>;
  const Ш = 600;
  const В = 120;
  const значения = [0, ...точки.map((т) => т.v)];
  const мин = Math.min(...значения);
  const макс = Math.max(...значения);
  const размах = макс - мин || 1;
  const y = (v: number) => В - 6 - ((v - мин) / размах) * (В - 12);
  const путь = значения.map((v, i) => `${i ? "L" : "M"}${((i / (значения.length - 1)) * Ш).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  const итог = значения[значения.length - 1];
  const цвет = итог >= 0 ? "#4ade80" : "#fb7185";
  return (
    <svg className="бот-кривая" viewBox={`0 0 ${Ш} ${В}`} preserveAspectRatio="none" aria-label="накопленный PnL">
      <line x1="0" x2={Ш} y1={y(0)} y2={y(0)} stroke="#2a3848" strokeDasharray="4 4" />
      <path d={`${путь} L${Ш},${y(0)} L0,${y(0)} Z`} fill={цвет} opacity="0.08" />
      <path d={путь} fill="none" stroke={цвет} strokeWidth="2" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

function СобытиеЖурнала({ з }: { з: Record<string, unknown> }) {
  const { t, режим: _р, событие, символ, ...остальное } = з;
  void _р;
  const текст = String(событие ?? "");
  const важное = /ВНИМАНИЕ|ошибка/i.test(текст) ? "бот-минус" : /сделка закрыта|лимитка выставлена|позиция открыта/.test(текст) ? "бот-акцент" : "";
  const детали = Object.entries(остальное)
    .filter(([, v]) => v != null && typeof v !== "object")
    .slice(0, 8)
    .map(([к, v]) => `${к}: ${v}`)
    .join(" · ");
  return (
    <div className="бот-событие">
      <span className="бот-время числа">{форматВремени(Date.parse(String(t)))}</span>
      <span className={`бот-событие-имя ${важное}`}>{текст}</span>
      {символ ? <b>{String(символ).replace("-USDT", "")}</b> : null}
      <span className="бот-событие-детали числа">{детали}</span>
    </div>
  );
}

export default function СтраницаБота() {
  const [режим, setРежим] = useState<Режим>("demo");
  const [данные, setДанные] = useState<Данные | null>(null);
  const [ошибка, setОшибка] = useState<string | null>(null);
  const [занят, setЗанят] = useState<string | null>(null);
  const [пинг, setПинг] = useState<number | null>(null);

  useEffect(() => {
    const сохранён = window.localStorage.getItem(КЛЮЧ_РЕЖИМА);
    if (сохранён === "live" || сохранён === "demo") setРежим(сохранён);
  }, []);

  const обновить = useCallback(async () => {
    try {
      const ответ = await fetch(`/api/bot?режим=${режим}`, { cache: "no-store" });
      const json = (await ответ.json()) as Данные & { ошибка?: string };
      if (!ответ.ok) throw new Error(json.ошибка ?? `HTTP ${ответ.status}`);
      setДанные((было) => {
        const биржаПустая = !json.биржа.позиции.length && !json.биржа.ордера.length && !json.биржа.баланс;
        if (json.биржа.ошибка && биржаПустая && было?.биржа) return { ...json, биржа: было.биржа };
        return json;
      });
      setОшибка(null);
    } catch (е) {
      setОшибка(е instanceof Error ? е.message : "нет связи с сервером");
    }
  }, [режим]);

  useEffect(() => {
    setДанные(null);
    void обновить();
    const таймер = window.setInterval(() => void обновить(), ОПРОС_МС);
    return () => window.clearInterval(таймер);
  }, [обновить]);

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

  const действие = useCallback(
    async (что: "переотбор") => {
      setЗанят(что);
      try {
        const ответ = await fetch(`/api/bot?режим=${режим}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ действие: что }),
        });
        const json = (await ответ.json()) as { ошибка?: string };
        if (!ответ.ok) throw new Error(json.ошибка ?? `HTTP ${ответ.status}`);
        await обновить();
      } catch (е) {
        setОшибка(е instanceof Error ? е.message : "ошибка действия");
      } finally {
        setЗанят(null);
      }
    },
    [режим, обновить]
  );

  const переключитьРежим = () => {
    const новый = режим === "demo" ? "live" : "demo";
    window.localStorage.setItem(КЛЮЧ_РЕЖИМА, новый);
    setРежим(новый);
  };

  const п = данные?.процесс;
  const жив = Boolean(п?.работает);
  const позиции = данные?.биржа.позиции ?? [];
  const ордера = данные?.биржа.ордера ?? [];
  const нереал = позиции.reduce((а, x) => а + (x.pnl || 0), 0);
  const с = данные?.сводка;
  const лимитки = ордера.filter((о) => рольОрдера(о) === "вход");
  const защита = useMemo(() => {
    const карта = new Map<string, { стоп?: number; тейк?: number }>();
    for (const о of ордера) {
      const р = рольОрдера(о);
      if (р !== "стоп" && р !== "тейк") continue;
      const з = карта.get(о.символ) ?? {};
      з[р] = о.стоп || о.цена;
      карта.set(о.символ, з);
    }
    return карта;
  }, [ордера]);
  const следующийОтбор = данные?.отбор ? (данные.отбор.время + данные.настройки.отбор.каждыеДней * 86400) * 1000 : null;

  return (
    <main className="страница">
      <header className="шапка-экрана бот-шапка">
        <div className="бот-марка">
          <div className={`h-2.5 w-2.5 shrink-0 rounded-full ${пинг != null && пинг < 400 ? "bg-emerald-400 shadow-[0_0_12px_#34d399]" : пинг != null ? "bg-rose-400" : "bg-slate-600"}`} />
          <span className="text-sm font-semibold tracking-[0.18em]">BINGX</span>
          <span className="бот-метка">ОТКАТ</span>
          <span
            className={`пинг числа ${пинг == null ? "" : пинг < 180 ? "пинг-ок" : пинг < 400 ? "пинг-средне" : "пинг-плохо"}`}
            title="задержка сети до BingX"
          >
            <span className="пинг-точка" />
            {пинг == null ? "—" : `${пинг} мс`}
          </span>
        </div>

        <div className="шапка-правая ml-auto flex items-center gap-4">
          <div className="шапка-счёт числа">
            <span>
              <em>Баланс</em> <b>{данные?.биржа.баланс ? данные.биржа.баланс.эквити.toFixed(2) : "—"}</b>
            </span>
            <span className="шапка-черта" aria-hidden="true" />
            <span>
              <em>Нереал</em> <b className={классPnl(нереал)}>{форматPnl(нереал)}</b>
            </span>
            <span className="шапка-черта" aria-hidden="true" />
            <span title="чистый PnL закрытых сделок Отката (после комиссий и фандинга)">
              <em>PnL</em> <b className={классPnl(с?.итого ?? 0)}>{с ? форматPnl(с.итого) : "—"}</b>
            </span>
            <span className="шапка-черта" aria-hidden="true" />
            <span>
              <em>Сегодня</em> <b className={классPnl(с?.сегодня ?? 0)}>{с ? форматPnl(с.сегодня) : "—"}</b>
            </span>
          </div>
          <button
            type="button"
            className="терминал-кнопка"
            disabled={!жив || Boolean(занят)}
            title="Пересчитать отбор систематических монет сейчас (занимает ~10 минут)"
            onClick={() => void действие("переотбор")}
          >
            ↻ отбор
          </button>
          <div className="flex h-7 items-center gap-2">
            <span className={`text-xs ${режим === "demo" ? "text-white" : "text-slate-500"}`}>Demo</span>
            <button className={`тумблер ${режим === "live" ? "тумблер-он" : ""}`} aria-label="режим" onClick={переключитьРежим}>
              <span className="тумблер-ручка" />
            </button>
            <span className={`text-xs ${режим === "live" ? "text-white" : "text-slate-500"}`}>Real</span>
          </div>
        </div>
      </header>

      <section className="бот-сетка">
        {ошибка || данные?.биржа.ошибка ? (
          <div className="терминал-ошибка бот-широкая">{ошибка ?? `Биржа: ${данные?.биржа.ошибка}`}</div>
        ) : null}

        <div className="бот-карта">
          <div className="бот-заголовок">
            <span>Итоги</span>
            <span className="числа">{с ? `${с.сделок} сделок` : ""}</span>
          </div>
          <div className="бот-цифры числа">
            <div className="бот-цифра">
              <em>Чистый PnL</em>
              <b className={классPnl(с?.итого ?? 0)}>{с ? форматPnl(с.итого) : "—"}</b>
            </div>
            <div className="бот-цифра">
              <em>Винрейт</em>
              <b>{с?.сделок ? `${(с.винрейт * 100).toFixed(0)}%` : "—"}</b>
            </div>
            <div className="бот-цифра">
              <em>Profit factor</em>
              <b>{!с?.сделок || !Number.isFinite(с.pf) ? "—" : с.pf.toFixed(2)}</b>
            </div>
            <div className="бот-цифра">
              <em>Средняя R</em>
              <b className={классPnl(с?.средняяR ?? 0)}>{с?.средняяR != null ? форматPnl(с.средняяR) : "—"}</b>
            </div>
            <div className="бот-цифра">
              <em>Лучшая</em>
              <b className="бот-плюс">{с?.сделок ? форматPnl(с.лучшая) : "—"}</b>
            </div>
            <div className="бот-цифра">
              <em>Худшая</em>
              <b className="бот-минус">{с?.сделок ? форматPnl(с.худшая) : "—"}</b>
            </div>
            <div className="бот-цифра">
              <em>Просадка</em>
              <b>{с?.сделок ? с.просадка.toFixed(2) : "—"}</b>
            </div>
            <div className="бот-цифра">
              <em>Комиссии</em>
              <b>{с?.сделок ? с.комиссии.toFixed(2) : "—"}</b>
            </div>
          </div>
          <Кривая точки={с?.кривая ?? []} />
          {с?.сделок ? (
            <div className="бот-подпись">
              тейк {с.поПричинам.тейк} · стоп {с.поПричинам.стоп} · по времени {с.поПричинам.время} · другое {с.поПричинам.другое}
            </div>
          ) : null}
        </div>

        <div className="бот-карта">
          <div className="бот-заголовок">
            <span>Открытые позиции</span>
            <span className="числа">
              {позиции.length}/{данные?.настройки.слотов ?? 6} слотов
            </span>
          </div>
          {позиции.length ? (
            <div className="бот-скролл">
              <table className="бот-таблица числа">
                <thead>
                  <tr>
                    <th>Монета</th>
                    <th>Сторона</th>
                    <th>Вход</th>
                    <th>Стоп / тейк</th>
                    <th>Свечей</th>
                    <th>PnL</th>
                  </tr>
                </thead>
                <tbody>
                  {позиции.map((x) => {
                    const з = защита.get(x.символ);
                    const long = /LONG/i.test(x.сторона) || (x.сторона === "BOTH" && x.колво > 0);
                    return (
                      <tr key={`${x.символ}-${x.сторона}`}>
                        <td className="бот-монета">{x.символ.replace("-USDT", "")}</td>
                        <td>
                          <span className={`бот-чип ${long ? "бот-чип-лонг" : "бот-чип-шорт"}`}>{long ? "LONG" : "SHORT"}</span>
                        </td>
                        <td>{форматЦены(x.средняя)}</td>
                        <td>
                          <span className={з?.стоп ? "бот-минус" : "бот-тревога"}>{з?.стоп ? форматЦены(з.стоп) : "нет стопа!"}</span> /{" "}
                          <span className="бот-плюс">{з?.тейк ? форматЦены(з.тейк) : "—"}</span>
                        </td>
                        <td>
                          {x.свечей ?? "—"}/{данные?.настройки.параметры.макс ?? 48}
                        </td>
                        <td className={классPnl(x.pnl)}>{форматPnl(x.pnl, 3)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="бот-пусто">Открытых позиций нет</div>
          )}

          <div className="бот-заголовок бот-заголовок-второй">
            <span>Лимитки на вход</span>
            <span className="числа">{лимитки.length}</span>
          </div>
          {лимитки.length ? (
            <div className="бот-скролл">
              <table className="бот-таблица числа">
                <thead>
                  <tr>
                    <th>Монета</th>
                    <th>Сторона</th>
                    <th>Цена</th>
                    <th>Кол-во</th>
                  </tr>
                </thead>
                <tbody>
                  {лимитки.map((о) => (
                    <tr key={о.id}>
                      <td className="бот-монета">{о.символ.replace("-USDT", "")}</td>
                      <td>
                        <span className={`бот-чип ${о.сторона === "BUY" ? "бот-чип-лонг" : "бот-чип-шорт"}`}>{о.сторона === "BUY" ? "LONG" : "SHORT"}</span>
                      </td>
                      <td>{форматЦены(о.цена)}</td>
                      <td>{о.колво}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="бот-пусто">Лимиток нет — новые ставятся на закрытии часа</div>
          )}
          {данные?.ждутИтога.length ? (
            <div className="бот-подпись">итог с биржи ещё не пришёл: {данные.ждутИтога.map((ж) => ж.символ.replace("-USDT", "")).join(", ")}</div>
          ) : null}
        </div>

        <div className="бот-карта">
          <div className="бот-заголовок">
            <span>Отобранные монеты</span>
            <span className="числа">{данные?.отбор ? `${данные.отбор.монеты.length} шт · ${форматВремени(данные.отбор.время * 1000)}` : "ещё не отобраны"}</span>
          </div>
          {данные?.отбор?.монеты.length ? (
            <div className="бот-скролл">
              <table className="бот-таблица числа">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Монета</th>
                    <th title="t-статистика стратегии за последние 180 дней — сила паттерна">t</th>
                    <th>PF</th>
                    <th>Сделок</th>
                  </tr>
                </thead>
                <tbody>
                  {данные.отбор.монеты.map((м, i) => {
                    const есть = позиции.some((x) => x.символ === м.символ);
                    const ждёт = лимитки.some((о) => о.символ === м.символ);
                    return (
                      <tr key={м.символ}>
                        <td className="бот-мут">{i + 1}</td>
                        <td className="бот-монета">
                          {м.символ.replace("-USDT", "")}
                          {есть ? <span className="бот-метка-мал бот-плюс"> позиция</span> : ждёт ? <span className="бот-метка-мал"> лимитка</span> : null}
                        </td>
                        <td>{м.t.toFixed(2)}</td>
                        <td>{м.pf.toFixed(2)}</td>
                        <td>{м.сделок}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="бот-пусто">Отбор запустится при старте (≈10 минут)</div>
          )}
          {следующийОтбор ? <div className="бот-подпись">следующий отбор: {форматВремени(следующийОтбор)}</div> : null}
        </div>

        <div className="бот-карта бот-широкая">
          <div className="бот-заголовок">
            <span>Закрытые сделки</span>
            <span className="числа">{данные?.сделки.length ?? 0}</span>
          </div>
          {данные?.сделки.length ? (
            <div className="бот-скролл">
              <table className="бот-таблица числа">
                <thead>
                  <tr>
                    <th>Закрыта</th>
                    <th>Монета</th>
                    <th>Сторона</th>
                    <th>Вход → выход</th>
                    <th>Кол-во</th>
                    <th>Причина</th>
                    <th>PnL</th>
                    <th>Комиссия</th>
                    <th>Чистый</th>
                    <th>R</th>
                  </tr>
                </thead>
                <tbody>
                  {данные.сделки.map((x) => (
                    <tr key={x.id}>
                      <td className="бот-мут">{форматВремени(x.закрыта)}</td>
                      <td className="бот-монета">{x.символ.replace("-USDT", "")}</td>
                      <td>
                        <span className={`бот-чип ${x.сторона === "LONG" ? "бот-чип-лонг" : "бот-чип-шорт"}`}>{x.сторона}</span>
                      </td>
                      <td>
                        {форматЦены(x.вход)} → {форматЦены(x.выход)}
                      </td>
                      <td>{x.колво}</td>
                      <td>{x.причина}</td>
                      <td className={классPnl(x.pnl)}>{форматPnl(x.pnl, 3)}</td>
                      <td className="бот-мут">{x.комиссия.toFixed(3)}</td>
                      <td className={классPnl(x.чистый)}>
                        <b>{форматPnl(x.чистый, 3)}</b>
                      </td>
                      <td className={классPnl(x.r ?? 0)}>{x.r != null ? форматPnl(x.r) : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="бот-пусто">Закрытых сделок пока нет. Каждая пишется с чистым PnL с биржи.</div>
          )}
        </div>

        <div className="бот-карта">
          <div className="бот-заголовок">
            <span>Журнал</span>
            <span className="числа">{данные?.журнал.length ?? 0}</span>
          </div>
          <div className="бот-скролл бот-журнал">
            {данные?.журнал.length ? данные.журнал.map((з, i) => <СобытиеЖурнала key={i} з={з} />) : <div className="бот-пусто">Пусто</div>}
          </div>
        </div>

        <div className="бот-карта">
          <div className="бот-заголовок">
            <span>Лог процесса</span>
            <span className="числа">{п?.pid ? `pid ${п.pid}${жив ? "" : " (не работает)"}` : ""}</span>
          </div>
          <pre className="бот-лог">{данные?.лог.length ? данные.лог.join("\n") : "лог пуст"}</pre>
        </div>

        <div className="бот-карта">
          <div className="бот-заголовок">
            <span>Стратегия</span>
          </div>
          {данные ? (
            <ul className="бот-правила">
              <li>
                Таймфрейм 1h. Тренд: EMA{данные.настройки.параметры.быстрая} {">"} EMA{данные.настройки.параметры.медленная} — только лонг, ниже — только шорт.
              </li>
              <li>Вход: лимитка на откат к EMA{данные.настройки.параметры.быстрая}, живёт одну свечу, переставляется каждый час.</li>
              <li>
                Стоп {данные.настройки.параметры.стоп} ATR, тейк {данные.настройки.параметры.цель} ATR — прикреплены к ордеру на бирже.
              </li>
              <li>Выход по времени: через {данные.настройки.параметры.макс} свечей по рынку.</li>
              <li>
                Риск {(данные.настройки.риск * 100).toFixed(1)}% депозита на сделку, до {данные.настройки.слотов} позиций, плечо ×{данные.настройки.плечо}.
              </li>
              <li>
                Отбор: топ-{данные.настройки.отбор.монет} по обороту, t {">"} {данные.настройки.отбор.порогT} за {данные.настройки.отбор.окноДней} дней, раз в{" "}
                {данные.настройки.отбор.каждыеДней} дней.
              </li>
            </ul>
          ) : (
            <div className="бот-пусто">загрузка…</div>
          )}
        </div>
      </section>
    </main>
  );
}
