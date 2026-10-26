/**
 * Выгрузка пробоев для поиска фильтров: детектор ядра с мягким конфигом, на каждый пробой —
 * признаки ядра (ядро/признаки.ts — те же, что проверяет бот) и разметка по будущему.
 *   COINS=A-USDT,B-USDT npx tsx исследование/выгрузка.ts '[правка-json]' > данные/пробой/пробои.csv
 * Без COINS — все монеты из кеша данные/свечи.
 */
import fs from "fs";
import path from "path";
import { конфигСтратегии, минимумБаров, сПравкой } from "@/ядро/конфиг";
import { ПРИЗНАКИ, признаки } from "@/ядро/признаки";
import { найтиПробой, разметить } from "@/ядро/пробой";
import { подготовить, type Бар } from "@/ядро/ряд";

/** Мягкий детектор: ловим почти всё, отсекать будут найденные фильтры. */
export const МЯГКО = {
  уровни: { горизонт: { минКасаний: 2 }, наклон: { минКасаний: 2 } },
  пробой: { минПробойПроцент: 0.02, максПробойПроцент: 3, минТелоAtr: 0.3, минТелоПроцент: 0.05, паузаБаров: 0 },
  фильтры: [],
};

function слить(а: unknown, б: unknown): unknown {
  if (!б || typeof б !== "object" || Array.isArray(б) || !а || typeof а !== "object") return б === undefined ? а : б;
  const out: Record<string, unknown> = { ...(а as Record<string, unknown>) };
  for (const [к, в] of Object.entries(б as Record<string, unknown>)) out[к] = слить((а as Record<string, unknown>)[к], в);
  return out;
}

const р = сПравкой(конфигСтратегии(), слить(МЯГКО, process.argv[2] ? JSON.parse(process.argv[2]) : {}));
if (р.ошибки.length) throw new Error(р.ошибки.join("; "));
const к = р.конфиг;

const ПАПКА = path.join(process.cwd(), "данные", "свечи");
const символы = (process.env.COINS?.split(",") ?? fs.readdirSync(ПАПКА).filter((ф) => ф.endsWith(".json")).map((ф) => ф.replace(/\.json$/, ""))).filter(Boolean);

console.log(["символ", "t", ...ПРИЗНАКИ, "верен", "итог", "баров", "лучший", "худший", "полный", "чистый05", "чистый07", "ход60", "рез"].join(","));

/** Эксперимент: свечи N минут из минутных (TF=5). Бот сейчас работает на 1m. */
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

const ч = (x: number) => (Number.isInteger(x) ? String(x) : x.toFixed(5));

for (const символ of символы) {
  const минутные = JSON.parse(fs.readFileSync(path.join(ПАПКА, `${символ}.json`), "utf8")) as Бар[];
  const бары = свернуть(минутные, Number(process.env.TF || 1));
  const ряд = подготовить(бары, к);
  let n = 0;
  for (let i = минимумБаров(к); i < бары.length; i += 1) {
    const п = найтиПробой(ряд, i, к);
    if (!п) continue;
    const б = бары[i];
    const з = п.вверх ? 1 : -1;
    const ф = признаки(ряд, i, п, к);
    const м = разметить(ряд, i, п, к);
    // Чистый ход: +цель% от закрытия раньше, чем цена ушла против на 0.5% / 0.7% (касанием).
    const чистый = (против: number) => {
      const цель = б.c * (1 + (з * к.разметка.цельПроцент) / 100);
      const стоп = б.c * (1 - (з * против) / 100);
      for (let k = i + 1; k <= Math.min(бары.length - 1, i + к.разметка.горизонтБаров); k += 1) {
        const x = бары[k];
        if (п.вверх ? x.l <= стоп : x.h >= стоп) return 0;
        if (п.вверх ? x.h >= цель : x.l <= цель) return 1;
      }
      return 0;
    };
    const ход60 = i + 60 < бары.length ? ((бары[i + 60].c - б.c) / б.c) * 100 * з : NaN;
    console.log(
      [символ, б.t, ...ПРИЗНАКИ.map((имя) => ч(ф[имя])), м.верен ? 1 : 0, м.итог, м.баров, ч(м.лучшийПроцент), ч(м.худшийПроцент), м.полный ? 1 : 0, чистый(0.5), чистый(0.7), ч(ход60), ч(м.результатПроцент)].join(",")
    );
    n += 1;
  }
  console.error(`${символ}: ${бары.length} баров, пробоев ${n}`);
}
