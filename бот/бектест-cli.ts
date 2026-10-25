/**
 * Бэктест из терминала — тот же код, что /api/backtest и бот:
 *   npm run backtest -- --дней 7
 *   npm run backtest -- --дней 3 --символы DOGE-USDT,SOL-USDT --правка '{"уровни":{"наклон":{"вкл":false}}}'
 */
import { конфигСтратегии, минимумБаров, сПравкой } from "@/ядро/конфиг";
import { бектест } from "@/ядро/движок";
import { МИНУТА, type Бар } from "@/ядро/ряд";
import type { Спека } from "@/ядро/стратегия";
import { историяМонеты, спекаДляЯдра } from "./история";
import { монетыТопа } from "./вселенная";

function аргумент(имя: string): string | undefined {
  const i = process.argv.indexOf(`--${имя}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

function проц(x: number | null): string {
  return x == null ? "—" : `${x.toFixed(1)}%`;
}

async function main() {
  let к = конфигСтратегии();
  const правка = аргумент("правка");
  if (правка) {
    const р = сПравкой(к, JSON.parse(правка));
    if (р.ошибки.length) throw new Error(р.ошибки.join("; "));
    к = р.конфиг;
  }
  const дней = Number(аргумент("дней") ?? 7);
  const символы = аргумент("символы")?.split(",") ?? (await монетыТопа(к.монет));
  const до = Math.floor(Date.now() / МИНУТА) * МИНУТА;
  const от = до - дней * 1440 * МИНУТА;
  const история: Record<string, Бар[]> = {};
  const спеки: Record<string, Спека> = {};
  for (const с of символы) {
    process.stdout.write(`свечи ${с}… `);
    история[с] = await историяМонеты(с, от - минимумБаров(к) * МИНУТА, до);
    спеки[с] = await спекаДляЯдра(с);
    console.log(история[с].length);
  }
  const р = бектест(история, к, спеки, от);
  const т = р.точность;
  console.log(`\nконфиг ${р.хеш}${правка ? " (с правкой)" : ""} · ${символы.length} монет · ${дней} дн`);
  console.log(`цель +${к.разметка.цельПроцент}% от ${к.разметка.от} за ${к.разметка.горизонтБаров} мин раньше возврата за уровень`);
  for (const [имя, x] of [["все", т], ["горизонт", т.горизонт], ["наклон", т.наклон], ["вверх", т.вверх], ["вниз", т.вниз]] as const) {
    console.log(`  ${имя.padEnd(9)} точность ${проц(x.точность).padStart(6)} · верных ${x.верных}/${x.полных} · возврат ${x.возвратов} · не дошли ${x.поВремени}`);
  }
  const поМонетам = new Map<string, { п: number; в: number }>();
  for (const с of р.сигналы) {
    if (!с.разметка.полный) continue;
    const м = поМонетам.get(с.символ) ?? { п: 0, в: 0 };
    м.п += 1;
    if (с.разметка.верен) м.в += 1;
    поМонетам.set(с.символ, м);
  }
  for (const [с, м] of поМонетам) console.log(`  ${с.padEnd(16)} ${проц((м.в / м.п) * 100).padStart(6)} (${м.в}/${м.п})`);
  const сд = р.сделки;
  console.log(
    `\nсделки: ${сд.сделок} · винрейт ${проц(сд.винрейт)} · pnl ${сд.pnl.toFixed(2)} USDT (${сд.pnlПроцент.toFixed(2)}%) · просадка ${сд.просадка.toFixed(2)}` +
      ` · тейк ${сд.тейков} / стоп ${сд.стопов} / время ${сд.поВремени} · лимиток ${сд.лимиток}, не исполнено ${сд.невзято}`
  );
  const отказы = new Map<string, number>();
  for (const с of р.сигналы) if (с.отказ) отказы.set(String(с.отказ).replace(/[\d.]+%/g, "N%"), (отказы.get(String(с.отказ).replace(/[\d.]+%/g, "N%")) ?? 0) + 1);
  if (отказы.size) console.log("сигналы без сделки:", Object.fromEntries(отказы));
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
