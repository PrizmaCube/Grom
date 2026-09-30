// Скан монет BingX: 1m-история последних дней по всем фьючерсам с достаточным оборотом + снимок стакана.
// node tests/скан/скачать.mjs [дней=4] [минОборот=2000000]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ХОСТ = "https://open-api.bingx.com";
const ПАПКА = path.join(path.dirname(fileURLToPath(import.meta.url)), "данные");
const [дней = 4, минОборот = 2_000_000] = process.argv.slice(2).map(Number);

async function get(путь, параметры) {
  for (let попытка = 0; ; попытка += 1) {
    try {
      const q = new URLSearchParams({ ...параметры, timestamp: String(Date.now()) });
      const r = await fetch(`${ХОСТ}${путь}?${q}`);
      const j = await r.json();
      if (j.code !== 0) throw new Error(`${путь}: ${j.code} ${j.msg}`);
      return j.data;
    } catch (е) {
      if (попытка >= 3) throw е;
      await пауза(2000 * (попытка + 1));
    }
  }
}
const пауза = (мс) => new Promise((р) => setTimeout(р, мс));

async function свечи(символ) {
  const от = Date.now() - дней * 86_400_000;
  const все = new Map();
  let до;
  for (;;) {
    const п = { symbol: символ, interval: "1m", limit: "1000" };
    if (до) п.endTime = String(до);
    const данные = await get("/openApi/swap/v3/quote/klines", п);
    if (!данные?.length) break;
    for (const к of данные) {
      const t = Math.floor(Number(к.time) / 1000);
      все.set(t, { time: t, open: +к.open, high: +к.high, low: +к.low, close: +к.close, volume: +к.volume });
    }
    const мин = Math.min(...данные.map((к) => Number(к.time)));
    if (мин <= от || (до && мин >= до)) break;
    до = мин - 1;
    await пауза(120);
  }
  return [...все.values()].filter((б) => б.time * 1000 >= от).sort((а, б) => а.time - б.time);
}

async function стакан(символ) {
  const д = await get("/openApi/swap/v2/quote/depth", { symbol: символ, limit: "20" });
  const b = (д.bids ?? []).map(([ц, к]) => [+ц, +к]);
  const a = (д.asks ?? []).map(([ц, к]) => [+ц, +к]);
  const лучшийB = Math.max(...b.map((у) => у[0]));
  const лучшийA = Math.min(...a.map((у) => у[0]));
  const сумма = (м) => м.reduce((с, [ц, к]) => с + ц * к, 0);
  return { спред: ((лучшийA - лучшийB) / лучшийB) * 100, bid20: сумма(b), ask20: сумма(a) };
}

fs.mkdirSync(ПАПКА, { recursive: true });
const тикеры = await get("/openApi/swap/v2/quote/ticker", {});
const монеты = тикеры
  .filter((т) => т.symbol.endsWith("-USDT") && +т.quoteVolume >= минОборот)
  .sort((а, б) => +б.quoteVolume - +а.quoteVolume);
console.log(`монет с оборотом ≥ ${минОборот}: ${монеты.length}`);
const сводка = [];
let k = 0;
for (const т of монеты) {
  k += 1;
  try {
    const ряд = await свечи(т.symbol);
    const ст = await стакан(т.symbol);
    fs.writeFileSync(path.join(ПАПКА, `${т.symbol}_1m.json`), JSON.stringify(ряд));
    сводка.push({ символ: т.symbol, оборот24: +т.quoteVolume, свечей: ряд.length, ...ст });
    if (k % 20 === 0) console.log(`${k}/${монеты.length}`);
  } catch (е) {
    console.log(т.symbol, е.message);
  }
}
fs.writeFileSync(path.join(ПАПКА, "_сводка.json"), JSON.stringify(сводка, null, 1));
console.log(`готово: ${сводка.length}`);
