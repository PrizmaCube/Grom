/** Санити-проверка движка: «купить и держать» = изменение цены минус комиссия. */
import fs from "node:fs";
import path from "node:path";
import { загрузить, прогнать } from "./движок";

const б = загрузить("BTC-USDT", "1h");
const с = прогнать(б, { прогрев: 1, вход: (i) => (i === 1 ? { лонг: true, вид: "рынок", sl: б[i].c * 0.01 } : null) });
console.log("сделок", с.length, "движок", (с[0].r * 100).toFixed(2) + "%", "цена", ((б[б.length - 1].c / б[2].o - 1) * 100).toFixed(2) + "%");

const файл = path.join(__dirname, "итог-1h.json");
if (fs.existsSync(файл)) {
  const r = JSON.parse(fs.readFileSync(файл, "utf8")) as { символ: string; семейство: string; обучение: { сделок: number; шарп: number }; проверка: { сделок: number; шарп: number } }[];
  for (const x of r) console.log(x.символ, x.семейство, "обуч", x.обучение.сделок, x.обучение.шарп.toFixed(1), "пров", x.проверка.сделок, x.проверка.шарп.toFixed(1));
}
