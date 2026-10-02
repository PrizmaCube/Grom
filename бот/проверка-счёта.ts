/** Снимок демо-счёта: баланс, позиции, открытые ордера. npx tsx --env-file=.env бот/проверка-счёта.ts */
import { запросБиржи, получитьБаланс } from "../библиотека/биржа";

const режим = "demo" as const;

function список(данные: unknown): Record<string, unknown>[] {
  if (Array.isArray(данные)) return данные as Record<string, unknown>[];
  if (данные && typeof данные === "object") {
    const о = данные as Record<string, unknown>;
    for (const ключ of ["orders", "positions", "data"]) {
      if (Array.isArray(о[ключ])) return о[ключ] as Record<string, unknown>[];
    }
  }
  return [];
}

async function главная() {
  const баланс = await получитьБаланс(режим);
  console.log("баланс", JSON.stringify(баланс));
  const ордера = список(await запросБиржи(режим, "GET", "/openApi/swap/v2/trade/openOrders"));
  console.log("ордеров", ордера.length);
  for (const о of ордера) {
    console.log([о.symbol, о.type, о.side, о.positionSide, "цена", о.price, "кол", о.origQty].join(" "));
  }
  const позиции = список(await запросБиржи(режим, "GET", "/openApi/swap/v2/user/positions")).filter(
    (п) => Math.abs(Number(п.positionAmt ?? 0)) > 0
  );
  console.log("позиций", позиции.length);
  for (const п of позиции) {
    console.log([п.symbol, п.positionSide, "кол", п.positionAmt, "вход", п.avgPrice, "pnl", п.unrealizedProfit].join(" "));
  }
}

void главная();
