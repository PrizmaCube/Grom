/**
 * Бэктест моментума на часовых свечах BingX из кеша данные/bingx-1h (исследование/bingx-часы.ts).
 * Тот же `прогнатьМоментум`, что в тесте идентичности и у бота.
 *   npx tsx бот/моментум-бектест.ts [дней] [правка-json]
 */
import fs from "fs";
import path from "path";
import { конфигСтратегии, сПравкой, хешКонфига, type Конфиг } from "@/ядро/конфиг";
import { матрицаИзСвечей, метрикиКривой, прогнатьМоментум, ЧАС, type Матрица } from "@/ядро/моментум";

const ПАПКА = path.join(process.env.ДАННЫЕ || path.join(process.cwd(), "данные"), "bingx-1h");

let кеш: { время: number; м: Матрица } | null = null;

export function матрицаBingx(): Матрица | null {
  if (!fs.existsSync(ПАПКА)) return null;
  const файлы = fs.readdirSync(ПАПКА).filter((ф) => ф.endsWith(".json"));
  if (!файлы.length) return null;
  const время = Math.max(...файлы.map((ф) => fs.statSync(path.join(ПАПКА, ф)).mtimeMs));
  if (кеш && кеш.время === время) return кеш.м;
  const свечи: Record<string, { t: number; c: number; qv: number }[]> = {};
  for (const ф of файлы) свечи[ф.replace(/\.json$/, "")] = JSON.parse(fs.readFileSync(path.join(ПАПКА, ф), "utf8"));
  кеш = { время, м: матрицаИзСвечей(свечи) };
  return кеш.м;
}

export function бектестМоментума(к: Конфиг, дней: number) {
  const м = матрицаBingx();
  if (!м) throw new Error("нет часовых свечей BingX: npx tsx исследование/bingx-часы.ts 400 120");
  const до = м.часы[м.часы.length - 1] + ЧАС;
  // Прогрев: 60 дней истории до первого решения (оборот за 30 дней, окно дохода, возраст монеты).
  const самоеРаннее = м.часы[0] + 60 * 24 * ЧАС;
  const от = Math.max(самоеРаннее, до - дней * 24 * ЧАС);
  const итог = прогнатьМоментум(м, к, хешКонфига(к), от, до);
  const ребалансы = итог.журнал.filter((з) => з.событие === "ребаланс");
  return {
    хеш: хешКонфига(к),
    от,
    до,
    монет: м.символы.length,
    метрики: метрикиКривой(итог.кривая),
    кривая: итог.кривая,
    ребалансов: ребалансы.length,
    последние: ребалансы.slice(-8),
    остановлен: итог.состояние.остановлен,
    оборотСредний: ребалансы.reduce((а, з) => а + Number(з.оборот), 0) / Math.max(1, ребалансы.length),
  };
}

if (process.argv[1]?.includes("моментум-бектест")) {
  const дней = Number(process.argv[2] ?? 365);
  const р = сПравкой(конфигСтратегии(), process.argv[3] ? JSON.parse(process.argv[3]) : {});
  if (р.ошибки.length) throw new Error(р.ошибки.join("; "));
  const и = бектестМоментума(р.конфиг, дней);
  const x = и.метрики;
  console.log(
    `BingX · ${и.монет} монет · ${new Date(и.от).toISOString().slice(0, 10)} → ${new Date(и.до).toISOString().slice(0, 10)} · конфиг ${и.хеш}\n` +
      `доход ${(x.доход * 100).toFixed(1)}% · годовых ${(x.доходГод * 100).toFixed(1)}% · шарп ${x.шарп.toFixed(2)} · просадка ${(x.просадка * 100).toFixed(1)}% · ребалансов ${и.ребалансов}` +
      (и.остановлен ? ` · ОСТАНОВЛЕН: ${и.остановлен}` : "")
  );
  const мес: Record<string, number> = {};
  for (let i = 1; i < и.кривая.length; i += 1) {
    const ключ = new Date(и.кривая[i].t).toISOString().slice(0, 7);
    мес[ключ] = (мес[ключ] ?? 1) * (и.кривая[i].капитал / и.кривая[i - 1].капитал);
  }
  console.log(Object.entries(мес).map(([м_, v]) => `${м_} ${((v - 1) * 100).toFixed(1)}%`).join(" · "));
}
