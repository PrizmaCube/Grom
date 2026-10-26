/**
 * Докачать 1m историю в кеш (данные/свечи) для исследования:
 *   npx tsx исследование/скачать.ts 60 DOGE-USDT,WIF-USDT
 */
import { историяМонеты } from "@/бот/история";
import { монетыТопа } from "@/бот/вселенная";
import { МИНУТА } from "@/ядро/ряд";

async function main() {
  const дней = Number(process.argv[2] ?? 60);
  const доп = (process.argv[3] ?? "").split(",").filter(Boolean);
  const символы = process.argv[4] === "только" ? доп : [...new Set([...(await монетыТопа(9)), ...доп])];
  const до = Math.floor(Date.now() / МИНУТА) * МИНУТА;
  for (const с of символы) {
    const t0 = Date.now();
    try {
      const бары = await историяМонеты(с, до - дней * 1440 * МИНУТА, до);
      console.log(`${с} ${бары.length} баров · ${((Date.now() - t0) / 1000).toFixed(0)} с`);
    } catch (e) {
      console.log(`${с} пропущена: ${e instanceof Error ? e.message : e}`);
    }
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
