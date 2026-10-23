import { прогнатьБектест, прогнатьСделки, type БарБектеста, type ПравилоСделки } from "../app/бектест-логика";

const ХОСТ = "https://open-api.bingx.com";
const МОНЕТЫ = ["AGT-USDT", "BTR-USDT", "MEW-USDT", "WLD-USDT", "1000PEPE-USDT", "INJ-USDT"];

async function get(путь: string, параметры: Record<string, string> = {}) {
  for (let попытка = 0; ; попытка += 1) {
    try {
      const q = new URLSearchParams({ ...параметры, timestamp: String(Date.now()) });
      const r = await fetch(`${ХОСТ}${путь}?${q}`);
      const j = (await r.json()) as { code: number; msg?: string; data: unknown };
      if (j.code !== 0) throw new Error(`${путь}: ${j.code} ${j.msg}`);
      return j.data;
    } catch (ошибка) {
      if (попытка >= 4) throw ошибка;
      await new Promise((р) => setTimeout(р, 300 * (попытка + 1)));
    }
  }
}

async function свечи(символ: string): Promise<БарБектеста[]> {
  const от = Date.now() - 5 * 24 * 60 * 60 * 1000;
  const все = new Map<number, БарБектеста>();
  let до = "";
  for (let страница = 0; страница < 8; страница += 1) {
    const п: Record<string, string> = { symbol: символ, interval: "1m", limit: "1000" };
    if (до) п.endTime = до;
    const данные = (await get("/openApi/swap/v3/quote/klines", п)) as { time: number; open: string; high: string; low: string; close: string }[];
    if (!данные?.length) break;
    for (const к of данные) {
      все.set(Number(к.time), { время: Number(к.time), open: +к.open, high: +к.high, low: +к.low, close: +к.close });
    }
    const мин = Math.min(...данные.map((к) => Number(к.time)));
    if (мин <= от || (до && мин >= Number(до))) break;
    до = String(мин - 1);
    await new Promise((р) => setTimeout(р, 80));
  }
  return [...все.entries()].sort((а, б) => а[0] - б[0]).map(([, б]) => б);
}

async function main() {
  const ряды = [];
  for (const имя of МОНЕТЫ) {
    const бары = await свечи(имя);
    const пробой = прогнатьБектест(бары, 200, undefined, { пробой: true, закол: false });
    ряды.push({ имя, бары, отметки: пробой.отметки });
    console.log(имя, "пробоев", пробой.статистика.пробоев, "точность", пробой.статистика.точностьПробоя?.toFixed(1));
  }
  const сетка: Partial<ПравилоСделки>[] = [];
  for (const тейкПроцент of [0.5, 0.8, 1]) {
    for (const стопПроцент of [0.2, 0.3, 0.45]) {
      for (const где of ["закрытие", "край"] as const) {
        сетка.push({ тейкПроцент, стопПроцент, где, трейлинг: false, ожидание: 3, отступПроцент: 0, максСвечей: 30 });
        сетка.push({
          тейкПроцент,
          стопПроцент,
          где,
          трейлинг: true,
          трейлингСтарт: 0.4,
          трейлингПроцент: 0.2,
          ожидание: 3,
          отступПроцент: 0,
          максСвечей: 30,
        });
      }
    }
  }
  const итоги = сетка.map((правило) => {
    let сделок = 0;
    let побед = 0;
    let сумма = 0;
    let невзятых = 0;
    for (const ряд of ряды) {
      const итог = прогнатьСделки(ряд.бары, ряд.отметки, правило);
      сделок += итог.сделок;
      побед += итог.побед;
      сумма += итог.суммаПроцент;
      невзятых += итог.невзятых;
    }
    return { правило, сделок, побед, сумма, невзятых, винрейт: сделок ? (побед / сделок) * 100 : 0 };
  });
  итоги.sort((а, б) => б.сумма - а.сумма);
  for (const ряд of итоги.slice(0, 12)) {
    const п = ряд.правило;
    console.log(
      `сумма ${ряд.сумма.toFixed(2)}%  WR ${ряд.винрейт.toFixed(1)}%  ${ряд.побед}/${ряд.сделок} мимо ${ряд.невзятых}  TP ${п.тейкПроцент} SL ${п.стопПроцент} ${п.где} трейлинг ${п.трейлинг ? "да" : "нет"}`
    );
  }
}

main().catch((ошибка) => {
  console.error(ошибка);
  process.exit(1);
});
