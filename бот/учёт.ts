/**
 * Общее для бота, сервера страницы /bot и тестов: файлы бота, разбор истории позиций BingX,
 * причина выхода, статистика закрытых сделок, распределение слотов под новые лимитки.
 */
import fs from "node:fs";
import path from "node:path";

export type РежимБота = "demo" | "live";

export const НАСТРОЙКИ_БОТА = {
  параметры: { быстрая: 50, медленная: 100, стоп: 2.5, цель: 2, макс: 48 },
  /** Доля депозита под риском в одной сделке (расстояние до стопа). */
  риск: 0.004,
  /** Одновременно позиций + выставленных лимиток. */
  слотов: 6,
  /** Потолок номинала одной позиции относительно депозита. */
  максНоминал: 1,
  плечо: 5,
  отбор: { монет: 160, окноДней: 180, порогT: 1.5, минСделок: 15, каждыеДней: 30 },
};

export function путиБота(режим: РежимБота) {
  const папка = path.join(process.cwd(), "бот", "данные-бота");
  return {
    папка,
    состояние: path.join(папка, `корзина-${режим}.json`),
    журнал: path.join(папка, `журнал-${режим}.jsonl`),
    сделки: path.join(папка, `сделки-${режим}.jsonl`),
    статус: path.join(папка, `статус-${режим}.json`),
    процесс: path.join(папка, `процесс-${режим}.json`),
    вывод: path.join(папка, `вывод-${режим}.log`),
    флагСтоп: path.join(папка, `стоп-${режим}.флаг`),
    флагОтбор: path.join(папка, `отбор-${режим}.флаг`),
  };
}

export type Отобранная = { символ: string; t: number; pf: number; сделок: number };

/** Лимитка, выставленная ботом: что планировали на входе. */
export type План = { сторона: "LONG" | "SHORT"; цена: number; sl: number; tp: number; колво: number; риск$: number; время: number };

export type ПоМонете = {
  /** Время открытия последней обработанной закрытой свечи (сек). */
  свеча: number;
  лимиткаId?: string;
  план?: План;
  /** Свеча, в которой открылась текущая позиция (сек). */
  входСвеча?: number;
  сторона?: "LONG" | "SHORT";
  /** Когда бот увидел позицию (мс) — по нему ищем её в истории. */
  открытаМс?: number;
  вход?: number;
  колво?: number;
  /** Бот сам закрыл по времени. */
  закрытПоВремени?: boolean;
};

/** Позиция закрылась, но биржа ещё не отдала её в истории — дозапрашиваем. */
export type ЖдётИтога = { символ: string; сторона: "LONG" | "SHORT"; открытаМс: number; план?: План; вход?: number; поВремени?: boolean; попыток: number };

export type СостояниеБота = {
  отбор?: { время: number; монеты: Отобранная[] };
  монеты: Record<string, ПоМонете>;
  ждутИтога?: ЖдётИтога[];
};

export type СтатусБота = {
  pid: number;
  режим: РежимБота;
  запущен: number;
  пульс: number;
  этап: string;
  последнийПроход?: number;
  ошибка?: string;
};

export type ЗакрытаяСделка = {
  id: string;
  символ: string;
  сторона: "LONG" | "SHORT";
  открыта: number;
  закрыта: number;
  вход: number;
  выход: number;
  колво: number;
  /** PnL по цене (без комиссий). */
  pnl: number;
  комиссия: number;
  фандинг: number;
  /** Чистый итог: pnl + комиссия + фандинг. */
  чистый: number;
  причина: "стоп" | "тейк" | "время" | "другое";
  /** Чистый итог в рисках плана (1R = планируемый убыток до стопа). */
  r?: number;
};

const число = (x: unknown) => {
  const n = Number(x);
  return Number.isFinite(n) ? n : 0;
};

export type ПозицияИстории = {
  id: string;
  символ: string;
  сторона: "LONG" | "SHORT";
  открыта: number;
  закрыта: number;
  вход: number;
  выход: number;
  колво: number;
  pnl: number;
  комиссия: number;
  фандинг: number;
  чистый: number;
};

/** Ответ /openApi/swap/v1/trade/positionHistory → закрытые позиции. */
export function разобратьИсторию(сырые: unknown): ПозицияИстории[] {
  const объект = (сырые ?? {}) as Record<string, unknown>;
  const список = Array.isArray(сырые) ? сырые : Array.isArray(объект.positionHistory) ? объект.positionHistory : [];
  return (список as Record<string, unknown>[])
    .map((п) => {
      const pnl = число(п.realisedProfit);
      const комиссия = число(п.positionCommission);
      const фандинг = число(п.totalFunding);
      const колво = Math.abs(число(п.closePositionAmt ?? п.positionAmt));
      return {
        id: String(п.positionId ?? `${п.symbol}-${п.updateTime}`),
        символ: String(п.symbol ?? ""),
        сторона: (String(п.positionSide ?? "").toUpperCase() === "SHORT" || число(п.positionAmt) < 0 ? "SHORT" : "LONG") as "LONG" | "SHORT",
        открыта: число(п.openTime),
        закрыта: число(п.updateTime ?? п.closeTime),
        вход: число(п.avgPrice),
        выход: число(п.avgClosePrice),
        колво,
        pnl,
        комиссия,
        фандинг,
        чистый: п.netProfit != null ? число(п.netProfit) : pnl + комиссия + фандинг,
      };
    })
    .filter((п) => п.символ && п.закрыта > 0 && п.колво > 0);
}

/** Монеты и лимитки, которые ведёт Откат. Скальпер их не трогает. */
export function владениеОтката(состояние: СостояниеБота): { символы: string[]; ордера: string[] } {
  const символы: string[] = [];
  const ордера: string[] = [];
  for (const [символ, м] of Object.entries(состояние.монеты ?? {})) {
    if (!м?.входСвеча && !м?.лимиткаId) continue;
    символы.push(символ);
    if (м.лимиткаId) ордера.push(String(м.лимиткаId));
  }
  return { символы, ордера };
}

function таЖеЦена(а: number, б: number): boolean {
  if (!(а > 0) || !(б > 0)) return false;
  return Math.abs(а - б) / Math.max(а, б) <= 0.001;
}

/**
 * Позиция на бирже принадлежит Откату.
 * Чужую (скальпер) не забираем: лимитка ещё висит или сторона и объём не совпали с планом.
 */
export function позицияНаша(
  м: ПоМонете | undefined,
  позиция: { сторона: string; колво: number } | undefined,
  ордера: { id: string }[]
): boolean {
  if (!м || !позиция || !позиция.колво) return false;
  const сторона = /SHORT/i.test(позиция.сторона) ? "SHORT" : /LONG/i.test(позиция.сторона) ? "LONG" : позиция.колво < 0 ? "SHORT" : "LONG";
  if (м.входСвеча) return !м.сторона || м.сторона === сторона;
  if (!м.лимиткаId || !м.план) return false;
  if (ордера.some((о) => о.id === м.лимиткаId)) return false;
  if (м.план.сторона !== сторона) return false;
  const колво = Math.abs(позиция.колво);
  return м.план.колво > 0 && Math.abs(колво - м.план.колво) / м.план.колво <= 0.2;
}

/** Id заявок Отката: его лимитка и стоп/тейк по ценам плана. Остальные ордера на монете не его. */
export function ордераНаши(
  ордера: { id: string; цена: number; стоп: number; позиция: string }[],
  м: ПоМонете | undefined
): string[] {
  if (!м) return [];
  const сторона = м.сторона ?? м.план?.сторона;
  const ids: string[] = [];
  for (const о of ордера) {
    if (м.лимиткаId && о.id === м.лимиткаId) {
      ids.push(о.id);
      continue;
    }
    if (!м.план) continue;
    if (сторона && о.позиция && о.позиция !== "BOTH" && о.позиция.toUpperCase() !== сторона) continue;
    const цена = о.стоп || о.цена;
    if (таЖеЦена(цена, м.план.sl) || таЖеЦена(цена, м.план.tp)) ids.push(о.id);
  }
  return ids;
}

/** Закрытие нашей позиции: та же сторона, открыта не раньше чем за 2 часа до того, как бот её увидел. */
export function найтиЗакрытие(история: ПозицияИстории[], ж: Pick<ЖдётИтога, "символ" | "сторона" | "открытаМс">): ПозицияИстории | null {
  const кандидаты = история
    .filter((п) => п.символ === ж.символ && п.сторона === ж.сторона && п.открыта >= ж.открытаМс - 2 * 3_600_000)
    .sort((а, б) => б.закрыта - а.закрыта);
  return кандидаты[0] ?? null;
}

/** Причина выхода по цене закрытия относительно плана: ближе к стопу — стоп, к тейку — тейк. */
export function причинаВыхода(выход: number, план: План | undefined, поВремени = false): ЗакрытаяСделка["причина"] {
  if (поВремени) return "время";
  if (!план || !(выход > 0)) return "другое";
  const доСтопа = Math.abs(выход - план.sl);
  const доТейка = Math.abs(выход - план.tp);
  const допуск = Math.abs(план.tp - план.sl) * 0.25;
  if (доСтопа <= допуск && доСтопа <= доТейка) return "стоп";
  if (доТейка <= допуск) return "тейк";
  return "другое";
}

export function собратьСделку(п: ПозицияИстории, ж: Pick<ЖдётИтога, "план" | "поВремени">): ЗакрытаяСделка {
  const риск = ж.план?.риск$ ?? 0;
  return {
    id: п.id,
    символ: п.символ,
    сторона: п.сторона,
    открыта: п.открыта,
    закрыта: п.закрыта,
    вход: п.вход,
    выход: п.выход,
    колво: п.колво,
    pnl: п.pnl,
    комиссия: п.комиссия,
    фандинг: п.фандинг,
    чистый: п.чистый,
    причина: причинаВыхода(п.выход, ж.план, ж.поВремени),
    r: риск > 0 ? +(п.чистый / риск).toFixed(2) : undefined,
  };
}

export type Сводка = {
  сделок: number;
  побед: number;
  винрейт: number;
  итого: number;
  комиссии: number;
  pf: number;
  средняя: number;
  средняяR: number | null;
  лучшая: number;
  худшая: number;
  просадка: number;
  сегодня: number;
  поПричинам: Record<ЗакрытаяСделка["причина"], number>;
  /** Накопленный чистый PnL после каждой сделки (по времени закрытия). */
  кривая: { t: number; v: number }[];
};

export function сводка(сделки: ЗакрытаяСделка[], сейчас = Date.now()): Сводка {
  const по = [...сделки].sort((а, б) => а.закрыта - б.закрыта);
  let итого = 0;
  let пик = 0;
  let просадка = 0;
  let плюс = 0;
  let минус = 0;
  const кривая: Сводка["кривая"] = [];
  const поПричинам: Сводка["поПричинам"] = { стоп: 0, тейк: 0, время: 0, другое: 0 };
  const начало = new Date(сейчас);
  начало.setHours(0, 0, 0, 0);
  let сегодня = 0;
  const rs: number[] = [];
  for (const с of по) {
    итого += с.чистый;
    if (с.чистый > 0) плюс += с.чистый;
    else минус -= с.чистый;
    пик = Math.max(пик, итого);
    просадка = Math.max(просадка, пик - итого);
    кривая.push({ t: с.закрыта, v: +итого.toFixed(4) });
    поПричинам[с.причина] += 1;
    if (с.закрыта >= начало.getTime()) сегодня += с.чистый;
    if (с.r != null) rs.push(с.r);
  }
  const побед = по.filter((с) => с.чистый > 0).length;
  return {
    сделок: по.length,
    побед,
    винрейт: по.length ? побед / по.length : 0,
    итого,
    комиссии: по.reduce((а, с) => а + с.комиссия, 0),
    pf: минус > 0 ? плюс / минус : плюс > 0 ? Infinity : 0,
    средняя: по.length ? итого / по.length : 0,
    средняяR: rs.length ? rs.reduce((а, б) => а + б, 0) / rs.length : null,
    лучшая: по.length ? Math.max(...по.map((с) => с.чистый)) : 0,
    худшая: по.length ? Math.min(...по.map((с) => с.чистый)) : 0,
    просадка,
    сегодня,
    поПричинам,
    кривая,
  };
}

/** Кому достанутся свободные слоты: сначала монеты с самым сильным паттерном (t отбора). */
export function распределитьСлоты<T extends { символ: string; приоритет: number }>(сигналы: T[], занято: number, слотов: number): T[] {
  const свободно = Math.max(0, слотов - занято);
  return [...сигналы].sort((а, б) => б.приоритет - а.приоритет).slice(0, свободно);
}

// ——— файлы ———
export function читатьJson<T>(файл: string, запас: T): T {
  try {
    return JSON.parse(fs.readFileSync(файл, "utf8")) as T;
  } catch {
    return запас;
  }
}

export function писатьJson(файл: string, данные: unknown) {
  fs.mkdirSync(path.dirname(файл), { recursive: true });
  const врем = `${файл}.tmp`;
  fs.writeFileSync(врем, JSON.stringify(данные, null, 2));
  fs.renameSync(врем, файл);
}

/** Последние `n` строк текстового файла (читает только хвост). */
export function хвостФайла(файл: string, n: number, байт = 256 * 1024): string[] {
  try {
    const размер = fs.statSync(файл).size;
    const от = Math.max(0, размер - байт);
    const fd = fs.openSync(файл, "r");
    const буфер = Buffer.alloc(размер - от);
    fs.readSync(fd, буфер, 0, буфер.length, от);
    fs.closeSync(fd);
    const строки = буфер.toString("utf8").split(/\r?\n/).filter(Boolean);
    return (от > 0 ? строки.slice(1) : строки).slice(-n);
  } catch {
    return [];
  }
}

export function читатьJsonl<T>(файл: string, n = 1000): T[] {
  return хвостФайла(файл, n, 4 * 1024 * 1024).flatMap((с) => {
    try {
      return [JSON.parse(с) as T];
    } catch {
      return [];
    }
  });
}
