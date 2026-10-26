/**
 * Часовые свечи BingX по крупнейшим монетам — проверка моментума на бирже, где он будет торговать.
 *   npx tsx исследование/bingx-часы.ts 400 120
 */
import fs from "fs";
import path from "path";
import { получитьСвечи } from "@/библиотека/биржа";

const ПАПКА = path.join("данные", "bingx-1h");
fs.mkdirSync(ПАПКА, { recursive: true });

async function повтор<T>(ф: () => Promise<T>): Promise<T> {
  for (let п = 0; ; п += 1) {
    try {
      return await ф();
    } catch (e) {
      if (п >= 6) throw e;
      await new Promise((r) => setTimeout(r, Math.min(60_000, 5000 * 2 ** п)));
    }
  }
}

async function main() {
  const дней = Number(process.argv[2] ?? 400);
  const сколько = Number(process.argv[3] ?? 120);
  const тикеры = (await (await fetch("https://open-api.bingx.com/openApi/swap/v2/quote/ticker")).json()) as { data: { symbol: string; quoteVolume: string }[] };
  const символы = тикеры.data
    .filter((т) => /^[A-Z0-9]+-USDT$/.test(т.symbol) && !/^NC/.test(т.symbol))
    .sort((а, б) => Number(б.quoteVolume) - Number(а.quoteVolume))
    .slice(0, сколько)
    .map((т) => т.symbol);
  const до = Math.floor(Date.now() / 3_600_000) * 3_600_000;
  const от = до - дней * 86_400_000;
  for (const с of символы) {
    const файл = path.join(ПАПКА, `${с}.json`);
    if (fs.existsSync(файл)) continue;
    const карта = new Map<number, { t: number; c: number; qv: number }>();
    let конец = до - 1;
    while (конец > от) {
      const свечи = await повтор(() => получитьСвечи(с, "1h", 1440, конец, true));
      if (!свечи.length) break;
      for (const св of свечи) if (св.время + 3_600_000 <= до) карта.set(св.время, { t: св.время, c: св.закрытие, qv: св.объём * св.закрытие });
      const старейший = Math.min(...свечи.map((x) => x.время));
      if (старейший >= конец) break;
      конец = старейший - 1;
    }
    fs.writeFileSync(файл, JSON.stringify([...карта.values()].sort((а, б) => а.t - б.t)));
    console.log(с, карта.size);
  }
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
