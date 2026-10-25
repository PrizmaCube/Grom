/**
 * Сверка бота с бэктестом: берём журнал demo-бота (данные/бот-demo.jsonl) с последнего старта,
 * прогоняем бэктест тем же ядром по тем же монетам за те же минуты и сравниваем события один к одному.
 *   npm run сверка            — demo: сигналы, лимитки, входы, выходы должны совпасть полностью
 *   npm run сверка -- live    — live: сравниваются только сигналы (исполнение там биржевое)
 */
import fs from "fs";
import path from "path";
import { конфигСтратегии, минимумБаров } from "@/ядро/конфиг";
import { бектест } from "@/ядро/движок";
import { МИНУТА, type Бар } from "@/ядро/ряд";
import type { Запись, Спека } from "@/ядро/стратегия";
import { историяМонеты, спекаДляЯдра } from "./история";

const режим = process.argv[2] === "live" ? "live" : "demo";
const ФАЙЛ = path.join(process.env.ДАННЫЕ || path.join(process.cwd(), "данные"), `бот-${режим}.jsonl`);
const СЛУЖЕБНЫЕ = new Set(["старт", "режим", "конфиг_сменён", "авария", "ошибка_биржи"]);

function ключ(з: Запись): string {
  const { режим: _р, ...остальное } = з as Запись & { режим?: string };
  void _р;
  return JSON.stringify(остальное);
}

async function main() {
  const строки = fs.readFileSync(ФАЙЛ, "utf8").trim().split("\n").map((с) => JSON.parse(с) as Запись);
  let старт = -1;
  for (let i = 0; i < строки.length; i += 1) if (строки[i].событие === "старт") старт = i;
  if (старт < 0) throw new Error("в журнале нет события «старт» — сбросьте demo и дайте боту поработать");
  const журнал = строки.slice(старт + 1).filter((з) => !СЛУЖЕБНЫЕ.has(з.событие));
  const от = строки[старт].t;
  const последняя = Math.max(от, ...журнал.map((з) => з.t));
  const к = конфигСтратегии();
  // Все монеты, которые бот вёл (а не только те, где были события): иначе не увидим сигнал, который бот пропустил.
  const состояние = JSON.parse(fs.readFileSync(path.join(path.dirname(ФАЙЛ), "бот.json"), "utf8")) as Record<string, { монеты?: Record<string, unknown> } | null>;
  const символы = Object.keys(состояние[режим]?.монеты ?? {}).sort();
  if (!символы.length) {
    console.log("бот ещё ничего не сделал — сравнивать нечего");
    return;
  }
  const история: Record<string, Бар[]> = {};
  const спеки: Record<string, Спека> = {};
  for (const с of символы) {
    история[с] = await историяМонеты(с, от - минимумБаров(к) * МИНУТА, последняя + МИНУТА);
    спеки[с] = await спекаДляЯдра(с);
  }
  const р = бектест(история, к, спеки, от);
  const нужно = (з: Запись) => (режим === "live" ? з.событие === "сигнал" : true);
  const бот = журнал.filter(нужно).map(ключ);
  const тест = р.журнал.filter((з) => з.t <= последняя && нужно(з)).map(ключ);
  const всего = Math.max(бот.length, тест.length);
  let совпало = 0;
  for (let i = 0; i < всего; i += 1) {
    if (бот[i] === тест[i]) {
      совпало += 1;
      continue;
    }
    console.log(`расхождение #${i}:\n  бот:     ${бот[i] ?? "—"}\n  бэктест: ${тест[i] ?? "—"}`);
    if (всего - совпало > 10) break;
  }
  console.log(`${режим}: монет ${символы.length}, с ${new Date(от).toISOString()} · событий бот ${бот.length} / бэктест ${тест.length} · совпало ${совпало}`);
  if (совпало !== всего) process.exit(1);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
