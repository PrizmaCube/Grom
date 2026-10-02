/**
 * Статистика характера: средняя доходность по часу UTC (и по часу недели) на 1h свечах.
 * Закономерность засчитываем, только если знак и значимость совпадают в ОБЕИХ половинах истории.
 * Запуск: npx tsx бот/исследование/сезонность.ts
 */
import { загрузить, символыСДанными, КОМИССИЯ_ТЕЙКЕР, ПРОСКАЛЬЗЫВАНИЕ } from "./движок";

const ЦЕНА_КРУГА = 2 * (КОМИССИЯ_ТЕЙКЕР + ПРОСКАЛЬЗЫВАНИЕ);

type Корзина = { n: number; s: number; s2: number };
const добавить = (к: Корзина, x: number) => {
  к.n += 1;
  к.s += x;
  к.s2 += x * x;
};
const t = (к: Корзина) => {
  if (к.n < 5) return 0;
  const m = к.s / к.n;
  const v = к.s2 / к.n - m * m;
  return v > 0 ? (m / Math.sqrt(v)) * Math.sqrt(к.n) : 0;
};

type Находка = { символ: string; окно: string; держать: number; средняя: number; t1: number; t2: number; n: number };
const находки: Находка[] = [];

for (const символ of символыСДанными("1h")) {
  const б = загрузить(символ, "1h");
  if (б.length < 4000) continue;
  const середина = Math.floor(б.length / 2);
  for (const держать of [1, 2, 4, 8]) {
    // час суток
    const половины = [0, 1].map(() => Array.from({ length: 24 }, () => ({ n: 0, s: 0, s2: 0 })));
    const неделя = [0, 1].map(() => Array.from({ length: 7 * 24 }, () => ({ n: 0, s: 0, s2: 0 })));
    for (let i = 0; i + держать < б.length; i += 1) {
      const д = new Date(б[i].t * 1000);
      const r = б[i + держать - 1].c / б[i].o - 1;
      const h = i < середина ? 0 : 1;
      добавить(половины[h][д.getUTCHours()], r);
      добавить(неделя[h][д.getUTCDay() * 24 + д.getUTCHours()], r);
    }
    for (let час = 0; час < 24; час += 1) {
      const [а, в] = [половины[0][час], половины[1][час]];
      const средняя = (а.s + в.s) / (а.n + в.n);
      if (Math.sign(t(а)) === Math.sign(t(в)) && Math.abs(t(а)) >= 2 && Math.abs(t(в)) >= 2 && Math.abs(средняя) > ЦЕНА_КРУГА * 1.5) {
        находки.push({ символ, окно: `ежедн ${String(час).padStart(2, "0")}:00 UTC`, держать, средняя, t1: t(а), t2: t(в), n: а.n + в.n });
      }
    }
    for (let к = 0; к < 168; к += 1) {
      const [а, в] = [неделя[0][к], неделя[1][к]];
      const средняя = (а.s + в.s) / (а.n + в.n);
      if (Math.sign(t(а)) === Math.sign(t(в)) && Math.abs(t(а)) >= 2.5 && Math.abs(t(в)) >= 2.5 && Math.abs(средняя) > ЦЕНА_КРУГА * 2) {
        const дни = ["вс", "пн", "вт", "ср", "чт", "пт", "сб"];
        находки.push({ символ, окно: `${дни[Math.floor(к / 24)]} ${String(к % 24).padStart(2, "0")}:00 UTC`, держать, средняя, t1: t(а), t2: t(в), n: а.n + в.n });
      }
    }
  }
}

находки.sort((а, б) => Math.min(Math.abs(б.t1), Math.abs(б.t2)) - Math.min(Math.abs(а.t1), Math.abs(а.t2)));
console.log(`находок (знак совпал в обеих половинах года, покрывает комиссию): ${находки.length}`);
for (const н of находки.slice(0, 60)) {
  console.log(
    `${н.символ.padEnd(26)} ${н.окно.padEnd(18)} держать ${н.держать}ч  средняя ${(н.средняя * 100).toFixed(3)}%  t ${н.t1.toFixed(1)} / ${н.t2.toFixed(1)}  n ${н.n}`
  );
}
