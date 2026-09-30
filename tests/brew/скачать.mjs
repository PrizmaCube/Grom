// Реальная история монеты для бэктеста: вся доступная 1m-история BingX + реальные сделки (тики).
// BingX не даёт свечей мельче 1m, а сделки — только последние 1000, поэтому тики копятся:
// каждый запуск дописывает новые сделки по id. Для непрерывной ленты запускать с --следить.
// node tests/brew/скачать.mjs [BREW-USDT] [--следить]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ХОСТ = "https://open-api.bingx.com";
const ПАПКА = path.join(path.dirname(fileURLToPath(import.meta.url)), "данные");
const символ = process.argv.slice(2).find((а) => !а.startsWith("--")) ?? "BREW-USDT";
const следить = process.argv.includes("--следить");
/** 1000 сделок BREW — это ~6 часов; опрос раз в 10 минут не теряет ни одной. */
const ОПРОС_МС = 10 * 60_000;

async function get(путь, параметры) {
  const q = new URLSearchParams({ ...параметры, timestamp: String(Date.now()) });
  const r = await fetch(`${ХОСТ}${путь}?${q}`);
  const j = await r.json();
  if (j.code !== 0) throw new Error(`${путь}: ${j.code} ${j.msg}`);
  return j.data;
}

const пауза = (мс) => new Promise((р) => setTimeout(р, мс));

async function свечи1m() {
  const файл = path.join(ПАПКА, `${символ}_1m.json`);
  const все = new Map();
  if (fs.existsSync(файл)) for (const б of JSON.parse(fs.readFileSync(файл, "utf8"))) все.set(б.time, б);
  let до;
  for (;;) {
    const п = { symbol: символ, interval: "1m", limit: "1000" };
    if (до) п.endTime = String(до);
    const данные = await get("/openApi/swap/v3/quote/klines", п);
    if (!данные?.length) break;
    let новых = 0;
    for (const к of данные) {
      const t = Math.floor(Number(к.time) / 1000);
      if (!все.has(t)) новых += 1;
      все.set(t, { time: t, open: +к.open, high: +к.high, low: +к.low, close: +к.close, volume: +к.volume });
    }
    const мин = Math.min(...данные.map((к) => Number(к.time)));
    if ((до && мин >= до) || (новых === 0 && до)) break;
    до = мин - 1;
    await пауза(200);
  }
  const ряд = [...все.values()].sort((а, б) => а.time - б.time);
  fs.writeFileSync(файл, JSON.stringify(ряд));
  const д = (t) => new Date(t * 1000).toISOString().slice(0, 16);
  console.log(`${символ} 1m: ${ряд.length} свечей, ${д(ряд[0].time)} .. ${д(ряд.at(-1).time)} UTC`);
}

async function сделки() {
  const файл = path.join(ПАПКА, `${символ}_сделки.json`);
  const все = new Map();
  if (fs.existsSync(файл)) for (const с of JSON.parse(fs.readFileSync(файл, "utf8"))) все.set(с.id, с);
  const было = все.size;
  const данные = await get("/openApi/swap/v2/quote/trades", { symbol: символ, limit: "1000" });
  const новые = данные.map((с) => ({
    id: Number(с.fillId ?? с.id),
    t: Number(с.time),
    цена: +с.price,
    объём: +с.qty,
    // isBuyerMaker: покупатель стоял лимиткой — агрессор продавец.
    продажа: Boolean(с.isBuyerMaker),
  }));
  const мин = Math.min(...новые.map((с) => с.id));
  const разрыв = было > 0 && !все.has(мин - 1) && Math.max(...все.keys()) < мин - 1;
  for (const с of новые) все.set(с.id, с);
  const ряд = [...все.values()].sort((а, б) => а.id - б.id);
  fs.writeFileSync(файл, JSON.stringify(ряд));
  const д = (t) => new Date(t).toISOString().slice(0, 19);
  console.log(
    `${символ} сделки: ${ряд.length} (+${ряд.length - было}), ${д(ряд[0].t)} .. ${д(ряд.at(-1).t)} UTC${разрыв ? " · РАЗРЫВ: опрос был слишком редким" : ""}`
  );
}

/** Стакан раз в 5 с: без него не понять, исполнится ли наш объём на пустом стакане скачка. */
const СТАКАН_МС = 5_000;
async function снимокСтакана() {
  const д = await get("/openApi/swap/v2/quote/depth", { symbol: символ, limit: "20" });
  const уровни = (м) => (м ?? []).map(([ц, к]) => [+ц, +к]);
  const строка = JSON.stringify({ t: Date.now(), b: уровни(д.bids), a: уровни(д.asks) });
  fs.appendFileSync(path.join(ПАПКА, `${символ}_стакан.jsonl`), `${строка}\n`);
}

fs.mkdirSync(ПАПКА, { recursive: true });
await свечи1m();
await сделки();
if (следить) {
  setInterval(() => {
    снимокСтакана().catch((е) => console.log("стакан:", е.message));
  }, СТАКАН_МС);
}
while (следить) {
  await пауза(ОПРОС_МС);
  try {
    await сделки();
  } catch (е) {
    console.log("ошибка", е.message);
  }
}
