/** Показать ордера бота на бирже; с --снять — отменить их. npx tsx --env-file=.env бот/проверка-ордера.ts [--снять] [--live] */
import { отменитьОрдер, запросБиржи, type Режим } from "../библиотека/биржа";

const режим: Режим = process.argv.includes("--live") ? "live" : "demo";
const символ = "QNT-USDT";

async function главная() {
  const данные = (await запросБиржи(режим, "GET", "/openApi/swap/v2/trade/openOrders", { symbol: символ })) as { orders?: Record<string, unknown>[] };
  const ордера = данные.orders ?? [];
  for (const о of ордера) {
    console.log(о.orderId, о.type, о.side, о.positionSide, "цена", о.price, "стоп", о.stopPrice, "кол", о.origQty, "SL", о.stopLoss, "TP", о.takeProfit);
  }
  if (!ордера.length) console.log("ордеров нет");
  if (process.argv.includes("--снять")) {
    for (const о of ордера) await отменитьОрдер(режим, символ, String(о.orderId));
    console.log(`снято: ${ордера.length}`);
  }
}

void главная();
