/**
 * Выгрузка кандидатов пробоя для ML: мягкий детектор ядра (как выгрузка.ts) + признаки ядра + доп. признаки.
 * Разметку (вход/стоп/тейк) считает Python по свечам — так можно перебрать схемы входа без повторной выгрузки.
 *   npx tsx исследование/выгрузка-ml.ts > данные/пробой/ml.csv
 * Колонки i, ценаУровня, закрытие, atr — для разметки по бару сигнала.
 */
import fs from "fs";
import path from "path";
import { конфигСтратегии, минимумБаров, сПравкой } from "@/ядро/конфиг";
import { ПРИЗНАКИ, признаки } from "@/ядро/признаки";
import { ДОП_ИСТОРИЯ, ДОП_ПРИЗНАКИ, допПризнаки } from "@/ядро/признаки-доп";
import { найтиПробой } from "@/ядро/пробой";
import { подготовить, type Бар } from "@/ядро/ряд";
import { МЯГКО_ML } from "@/ядро/фильтр-ml";

function слить(а: unknown, б: unknown): unknown {
  if (!б || typeof б !== "object" || Array.isArray(б) || !а || typeof а !== "object") return б === undefined ? а : б;
  const out: Record<string, unknown> = { ...(а as Record<string, unknown>) };
  for (const [к, в] of Object.entries(б as Record<string, unknown>)) out[к] = слить((а as Record<string, unknown>)[к], в);
  return out;
}

const р = сПравкой(конфигСтратегии(), слить(МЯГКО_ML, process.argv[2] ? JSON.parse(process.argv[2]) : {}));
if (р.ошибки.length) throw new Error(р.ошибки.join("; "));
const к = р.конфиг;

const ПАПКА = path.join(process.cwd(), "данные", "свечи");
const символы = (process.env.COINS?.split(",") ?? fs.readdirSync(ПАПКА).filter((ф) => ф.endsWith(".json")).map((ф) => ф.replace(/\.json$/, ""))).filter(Boolean);
const ПАУЗА = Number(process.env.PAUSE ?? 10);

const TF = Number(process.env.TF || 1);
/** Свечи TF минут из минутных; t — открытие старшей свечи. Python входит по 1m после её закрытия (t + TF мин). */
function свернуть(бары: Бар[], n: number): Бар[] {
  if (n <= 1) return бары;
  const out: Бар[] = [];
  for (const б of бары) {
    const t = Math.floor(б.t / (n * 60_000)) * n * 60_000;
    const п = out[out.length - 1];
    if (п && п.t === t) {
      п.h = Math.max(п.h, б.h);
      п.l = Math.min(п.l, б.l);
      п.c = б.c;
      п.v += б.v;
    } else out.push({ t, o: б.o, h: б.h, l: б.l, c: б.c, v: б.v });
  }
  return out;
}
const читать = (с: string) => свернуть(JSON.parse(fs.readFileSync(path.join(ПАПКА, `${с}.json`), "utf8")) as Бар[], TF);
const btcБары = fs.existsSync(path.join(ПАПКА, "BTC-USDT.json")) ? читать("BTC-USDT") : [];
const btcРяд = подготовить(btcБары, к);
const btcИндекс = new Map(btcБары.map((б, i) => [б.t, i]));

console.log(["символ", "t", "tf", "ценаУровня", "закрытие", "atr", "типУровня", ...ПРИЗНАКИ, ...ДОП_ПРИЗНАКИ].join(","));
const ч = (x: number) => (Number.isInteger(x) ? String(x) : Number.isFinite(x) ? String(Number(x.toPrecision(8))) : "");

for (const символ of символы) {
  const бары = читать(символ);
  const ряд = подготовить(бары, к);
  const старт = Math.max(минимумБаров(к), ДОП_ИСТОРИЯ);
  let n = 0;
  let пауза = -1;
  for (let i = старт; i < бары.length; i += 1) {
    if (i < пауза) continue;
    const п = найтиПробой(ряд, i, к);
    if (!п) continue;
    пауза = i + ПАУЗА + 1;
    const ф = признаки(ряд, i, п, к);
    const j = btcИндекс.get(бары[i].t);
    const д = допПризнаки(ряд, i, п, j == null ? null : { ряд: btcРяд, i: j });
    console.log(
      [символ, бары[i].t, TF, ч(п.ценаУровня), ч(п.закрытие), ч(п.atr), п.уровень.тип, ...ПРИЗНАКИ.map((x) => ч(ф[x])), ...ДОП_ПРИЗНАКИ.map((x) => ч(д[x]))].join(",")
    );
    n += 1;
  }
  console.error(`${символ}: ${бары.length} баров, кандидатов ${n}`);
}
