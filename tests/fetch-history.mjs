// Скачивает историю свечей BingX (live, публичный API) для реплей-тестов.
// node tests/fetch-history.mjs [ALLINU-USDT ...]  — без аргументов: ALLINU + самые волатильные монеты дня.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ХОСТ = "https://open-api.bingx.com";
const ПАПКА = process.env.HISTORY_DIR
  ? path.resolve(process.env.HISTORY_DIR)
  : path.join(path.dirname(fileURLToPath(import.meta.url)), "history");
const ТФ = ["5m", "1m"];
const БАРОВ = 1440;

async function get(путь, параметры) {
  const q = new URLSearchParams({ ...параметры, timestamp: String(Date.now()) });
  const r = await fetch(`${ХОСТ}${путь}?${q}`);
  const j = await r.json();
  if (j.code !== 0) throw new Error(`${путь}: ${j.code} ${j.msg}`);
  return j.data;
}

async function свечи(символ, тф) {
  const все = new Map();
  let до;
  while (все.size < БАРОВ) {
    const п = { symbol: символ, interval: тф, limit: "1000" };
    if (до) п.endTime = String(до);
    const данные = await get("/openApi/swap/v3/quote/klines", п);
    if (!данные?.length) break;
    for (const к of данные) {
      все.set(Number(к.time), { time: Math.floor(Number(к.time) / 1000), open: +к.open, high: +к.high, low: +к.low, close: +к.close, volume: +к.volume });
    }
    const мин = Math.min(...данные.map((к) => Number(к.time)));
    if (до && мин >= до) break;
    до = мин - 1;
    await new Promise((р) => setTimeout(р, 250));
  }
  return [...все.values()].sort((а, б) => а.time - б.time).slice(-БАРОВ);
}

async function волатильные(n) {
  const тикеры = await get("/openApi/swap/v2/quote/ticker", {});
  return тикеры
    .filter((т) => /-USDT$/.test(т.symbol) && Number(т.quoteVolume) > 3_000_000)
    .sort((а, б) => Math.abs(+б.priceChangePercent) - Math.abs(+а.priceChangePercent))
    .slice(0, n)
    .map((т) => т.symbol);
}

const символы = process.argv.slice(2).length ? process.argv.slice(2) : [...new Set(["ALLINU-USDT", ...(await волатильные(9))])];
fs.mkdirSync(ПАПКА, { recursive: true });
for (const с of символы) {
  for (const тф of ТФ) {
    try {
      const ряд = await свечи(с, тф);
      fs.writeFileSync(path.join(ПАПКА, `${с}_${тф}.json`), JSON.stringify(ряд));
      console.log(с, тф, ряд.length);
    } catch (е) {
      console.log(с, тф, "ошибка", е.message);
    }
  }
}
