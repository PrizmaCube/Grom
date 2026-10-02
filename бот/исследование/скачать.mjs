// Длинная история свечей BingX (live, публичный API) для поиска закономерностей.
// node бот/исследование/скачать.mjs [SYM ...]  — без аргументов: топ-40 по обороту.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ХОСТ = "https://open-api.bingx.com";
const ПАПКА = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "данные");
const ДНЕЙ = { "5m": 90, "15m": 365, "1h": 365 };
const МС = { "5m": 300_000, "15m": 900_000, "1h": 3_600_000 };

async function get(путь, параметры, попытка = 0) {
  const q = new URLSearchParams({ ...параметры, timestamp: String(Date.now()) });
  try {
    const r = await fetch(`${ХОСТ}${путь}?${q}`, { signal: AbortSignal.timeout(15000) });
    const j = await r.json();
    if (j.code !== 0) throw new Error(`${путь}: ${j.code} ${j.msg}`);
    return j.data;
  } catch (е) {
    if (попытка >= 4) throw е;
    await new Promise((р) => setTimeout(р, 1500 * (попытка + 1)));
    return get(путь, параметры, попытка + 1);
  }
}

async function свечи(символ, тф) {
  const все = new Map();
  const начало = Date.now() - ДНЕЙ[тф] * 86_400_000;
  let до = Date.now();
  for (let шаг = 0; шаг < 200 && до > начало; шаг += 1) {
    const данные = await get("/openApi/swap/v3/quote/klines", {
      symbol: символ,
      interval: тф,
      limit: "1000",
      endTime: String(до),
      startTime: String(Math.max(начало, до - 1000 * МС[тф])),
    });
    if (!данные?.length) break;
    for (const к of данные) {
      все.set(Number(к.time), [Math.floor(Number(к.time) / 1000), +к.open, +к.high, +к.low, +к.close, +к.volume]);
    }
    const мин = Math.min(...данные.map((к) => Number(к.time)));
    if (мин >= до) break;
    до = мин - 1;
    await new Promise((р) => setTimeout(р, 120));
  }
  return [...все.values()].sort((а, б) => а[0] - б[0]);
}

async function топ(n) {
  const тикеры = await get("/openApi/swap/v2/quote/ticker", {});
  return тикеры
    .filter((т) => /-USDT$/.test(т.symbol) && !/^(USDC|FDUSD|TUSD)-/.test(т.symbol))
    .sort((а, б) => Number(б.quoteVolume) - Number(а.quoteVolume))
    .slice(0, n)
    .map((т) => т.symbol);
}

// --места=41-160 — диапазон мест в рейтинге оборота вместо топ-40.
const аргМеста = process.argv.find((а) => а.startsWith("--места="));
const явные = process.argv.slice(2).filter((а) => !а.startsWith("--"));
let символы;
if (явные.length) символы = явные;
else if (аргМеста) {
  const [от, до] = аргМеста.slice(8).split("-").map(Number);
  символы = (await топ(до)).slice(от - 1);
} else символы = await топ(40);
fs.mkdirSync(ПАПКА, { recursive: true });
console.log(символы.join(" "));
for (const с of символы) {
  for (const тф of Object.keys(ДНЕЙ)) {
    const файл = path.join(ПАПКА, `${с}_${тф}.json`);
    if (fs.existsSync(файл) && Date.now() - fs.statSync(файл).mtimeMs < 6 * 3600_000) continue;
    try {
      const ряд = await свечи(с, тф);
      fs.writeFileSync(файл, JSON.stringify(ряд));
      console.log(с, тф, ряд.length, ряд.length ? new Date(ряд[0][0] * 1000).toISOString().slice(0, 10) : "");
    } catch (е) {
      console.log(с, тф, "ошибка", е.message);
    }
  }
}
