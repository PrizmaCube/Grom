/**
 * Уровни для графика — тем же ядром и тем же конфигом, что видит бот: на экране ровно те линии,
 * пробой которых бот считает сигналом. Только по закрытым 1m свечам; живая свеча уровни не двигает.
 */
import { конфигСтратегии } from "@/ядро/конфиг";
import { МИНУТА, подготовить, type Бар } from "@/ядро/ряд";
import { уровниДо } from "@/ядро/уровни";

const к = конфигСтратегии();

export type ЛинияГрафика = {
  сопротивление: boolean;
  касания: number;
  /** Секунды для lightweight-charts. */
  t0: number;
  p0: number;
  t1: number;
  p1: number;
};

type БарГрафика = { time: number; open: number; high: number; low: number; close: number };

export function уровниДляГрафика(бары: readonly БарГрафика[], сейчас = Date.now()): ЛинияГрафика[] {
  if (бары.length < 3) return [];
  const последний = бары[бары.length - 1];
  const закрытые: Бар[] = [];
  for (const б of бары) {
    const t = Number(б.time) * 1000;
    if (t + МИНУТА > сейчас) continue;
    закрытые.push({ t, o: б.open, h: б.high, l: б.low, c: б.close, v: 0 });
  }
  const ряд = подготовить(закрытые, к);
  const n = закрытые.length;
  const цена = последний.close;
  const t1 = Number(последний.time);
  const линии = уровниДо(ряд, n, к)
    .map((у) => ({
      сопротивление: у.сторона === "сопротивление",
      касания: у.касания,
      t0: Math.floor(закрытые[у.i0].t / 1000),
      p0: у.цена,
      t1,
      p1: у.цена,
    }))
    .filter((л) => л.p1 > 0 && Math.abs(л.p1 - цена) / цена <= 0.03)
    .sort((а, б) => б.касания - а.касания || Math.abs(а.p1 - цена) - Math.abs(б.p1 - цена));
  return линии.slice(0, 4);
}
