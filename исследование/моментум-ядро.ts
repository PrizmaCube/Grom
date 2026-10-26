/**
 * Бэктест TS-ядра моментума на часовой матрице Binance (исследование/матрица.py) — сверка с Python.
 *   npx tsx исследование/моментум-ядро.ts [правка-json]
 */
import fs from "fs";
import { конфигСтратегии, сПравкой, хешКонфига } from "@/ядро/конфиг";
import { метрикиКривой, прогнатьМоментум, ЧАС, type Матрица } from "@/ядро/моментум";

const р = сПравкой(конфигСтратегии(), process.argv[2] ? JSON.parse(process.argv[2]) : {});
if (р.ошибки.length) throw new Error(р.ошибки.join("; "));
const к = р.конфиг;
const мета = JSON.parse(fs.readFileSync("данные/матрица/мета.json", "utf8")) as { часы0: number; часов: number; символы: string[] };
const читать = (ф: string) => {
  const б = fs.readFileSync(ф);
  const все = new Float64Array(б.buffer, б.byteOffset, б.byteLength / 8);
  return мета.символы.map((_, s) => все.subarray(s * мета.часов, (s + 1) * мета.часов));
};
const м: Матрица = {
  часы: Array.from({ length: мета.часов }, (_, h) => мета.часы0 + h * ЧАС),
  символы: мета.символы,
  c: читать("данные/матрица/c.bin"),
  qv: читать("данные/матрица/qv.bin"),
};
const ф = JSON.parse(fs.readFileSync("данные/матрица/фандинг.json", "utf8")) as Record<string, Record<string, number>>;
const поЧасу = new Map<number, Record<string, number>>();
for (const [символ, ряд] of Object.entries(ф)) for (const [t, r] of Object.entries(ряд)) {
  const x = поЧасу.get(Number(t)) ?? {};
  x[символ] = r;
  поЧасу.set(Number(t), x);
}
const от = process.env.FROM ? Date.parse(process.env.FROM) : Date.UTC(2020, 2, 1);
const до = м.часы[м.часы.length - 1] + ЧАС;
const t0 = Date.now();
const итог = прогнатьМоментум(м, к, хешКонфига(к), от, до, (T) => поЧасу.get(T) ?? {});
const кр = итог.кривая;
const граница = Date.UTC(2024, 0, 1);
const fmt = (x: ReturnType<typeof метрикиКривой>) =>
  `шарп ${x.шарп.toFixed(2)} · год ${(x.доходГод * 100).toFixed(1)}% · просадка ${(x.просадка * 100).toFixed(1)}%`;
console.log(`TS-ядро моментума · ${((Date.now() - t0) / 1000).toFixed(0)} с · ребалансов ${итог.журнал.filter((з) => з.событие === "ребаланс").length}`);
console.log("весь    ", fmt(метрикиКривой(кр)));
console.log("обуч    ", fmt(метрикиКривой(кр.filter((x) => x.t < граница))));
console.log("тест    ", fmt(метрикиКривой(кр.filter((x) => x.t >= граница))));
const годы: Record<string, string> = {};
for (let г = 2020; г <= 2026; г += 1) {
  const ч = кр.filter((x) => new Date(x.t).getUTCFullYear() === г);
  if (ч.length > 1) годы[г] = `${((ч[ч.length - 1].капитал / ч[0].капитал - 1) * 100).toFixed(0)}%`;
}
console.log("по годам", годы);
if (итог.состояние.остановлен) console.log("ОСТАНОВЛЕН:", итог.состояние.остановлен);
fs.writeFileSync("данные/матрица/кривая-ts.json", JSON.stringify(кр));
