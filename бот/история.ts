/**
 * Минутные свечи BingX — один источник для бэктеста и бота.
 * История кешируется на диск (данные/свечи/<монета>.json) и докачивается только недостающим хвостом.
 */
import fs from "fs";
import path from "path";
import { получитьСвечи, спекаКонтракта } from "@/библиотека/биржа";
import { закрытыеБары, МИНУТА, type Бар } from "@/ядро/ряд";
import type { Спека } from "@/ядро/стратегия";

const ПАПКА = path.join(process.env.ДАННЫЕ || path.join(process.cwd(), "данные"), "свечи");
const ПАЧКА = 1440;

function файл(символ: string) {
  return path.join(ПАПКА, `${символ}.json`);
}

function прочитать(символ: string): Бар[] {
  try {
    const d = JSON.parse(fs.readFileSync(файл(символ), "utf8")) as Бар[];
    return Array.isArray(d) ? d : [];
  } catch {
    return [];
  }
}

function записать(символ: string, бары: Бар[]) {
  fs.mkdirSync(ПАПКА, { recursive: true });
  const врем = `${файл(символ)}.tmp`;
  fs.writeFileSync(врем, JSON.stringify(бары));
  fs.renameSync(врем, файл(символ));
}

function слить(а: Бар[], б: Бар[]): Бар[] {
  const карта = new Map<number, Бар>();
  for (const x of а) карта.set(x.t, x);
  for (const x of б) карта.set(x.t, x);
  return [...карта.values()].sort((x, y) => x.t - y.t);
}

/** Лимит частоты (100410) или сеть — ждём и повторяем: обрыв посреди истории оставил бы дыру в кеше. */
async function пачкаСПовтором(символ: string, конец: number) {
  for (let попытка = 0; ; попытка += 1) {
    try {
      return await получитьСвечи(символ, "1m", ПАЧКА, конец, true);
    } catch (e) {
      if (попытка >= 6) throw e;
      await new Promise((r) => setTimeout(r, Math.min(60_000, 5_000 * 2 ** попытка)));
    }
  }
}

/** Закрытые бары в [от; до) — сначала с диска, недостающее с биржи пачками назад от `до`. */
async function скачатьОтрезок(символ: string, от: number, до: number): Promise<Бар[]> {
  let собрано: Бар[] = [];
  let конец = до - 1;
  for (let шаг = 0; шаг < 400 && конец >= от; шаг += 1) {
    const свечи = await пачкаСПовтором(символ, конец);
    const бары = закрытыеБары(свечи, Date.now());
    if (!бары.length) break;
    собрано = слить(собрано, бары);
    const старейший = бары[0].t;
    if (старейший >= конец) break;
    конец = старейший - 1;
  }
  return собрано.filter((б) => б.t >= от && б.t < до);
}

export async function историяМонеты(символ: string, от: number, до = Date.now()): Promise<Бар[]> {
  let есть = прочитать(символ);
  const первый = есть[0]?.t ?? Infinity;
  const последний = есть[есть.length - 1]?.t ?? -Infinity;
  let новые: Бар[] = [];
  if (от < первый) новые = новые.concat(await скачатьОтрезок(символ, от, Math.min(первый, до)));
  // Дыры внутри кеша (прошлый запрос начинался позже последнего бара) — докачиваем. Короткие пропуски
  // бывают у самой биржи, их не трогаем, иначе каждый запуск спрашивал бы одно и то же.
  for (let k = 1; k < есть.length; k += 1) {
    const а = есть[k - 1].t + МИНУТА;
    const б = есть[k].t;
    if (б - а > 60 * МИНУТА && б > от && а < до) новые = новые.concat(await скачатьОтрезок(символ, Math.max(а, от), Math.min(б, до)));
  }
  if (до > последний + МИНУТА) новые = новые.concat(await скачатьОтрезок(символ, Math.max(от, последний + МИНУТА), до));
  if (новые.length) {
    есть = слить(есть, новые);
    записать(символ, есть);
  }
  return есть.filter((б) => б.t >= от && б.t < до && б.t + МИНУТА <= Date.now());
}

/** Последние `n` закрытых баров без кеша — для бота на каждой минуте. */
export async function последниеБары(символ: string, n: number): Promise<Бар[]> {
  const свечи = await получитьСвечи(символ, "1m", Math.min(n + 2, 1440), Date.now(), true);
  return закрытыеБары(свечи, Date.now()).slice(-n);
}

export async function спекаДляЯдра(символ: string): Promise<Спека> {
  const с = await спекаКонтракта(символ);
  return { шагЦены: с.шагЦены, шагКолва: с.шагКолва, минКолво: с.минКолво, минUsdt: с.минUsdt };
}
