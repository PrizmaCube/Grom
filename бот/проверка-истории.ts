/** Разовая проверка: что отдаёт BingX positionHistory на демо. npx tsx --env-file=.env бот/проверка-истории.ts SYMBOL */
import { запросБиржи } from "../библиотека/биржа";

async function главная() {
  const символ = process.argv[2] ?? "BTC-USDT";
  const конец = Date.now();
  const данные = await запросБиржи("demo", "GET", "/openApi/swap/v1/trade/positionHistory", {
    symbol: символ,
    startTs: конец - 7 * 86_400_000,
    endTs: конец,
    pageSize: 10,
  });
  console.log(JSON.stringify(данные, null, 1).slice(0, 2500));
}

void главная().catch((е) => console.error("ошибка:", е instanceof Error ? е.message : е));
