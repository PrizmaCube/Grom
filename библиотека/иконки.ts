import fs from "fs";
import path from "path";

const ПАПКА_ЛОКАЛЬНЫХ = path.join(process.cwd(), "public", "crypto-icons");
const ПУТЬ_КЭША = path.join(process.cwd(), "данные", "иконки.json");

let локальные: Set<string> | null = null;
let кэшПамять: Record<string, string> | null = null;
let записьКэша: Promise<void> = Promise.resolve();

function списокЛокальных(): Set<string> {
  if (локальные) return локальные;
  try {
    локальные = new Set(
      fs
        .readdirSync(ПАПКА_ЛОКАЛЬНЫХ)
        .filter((файл) => файл.endsWith(".svg") && файл !== "generic.svg")
        .map((файл) => файл.slice(0, -4))
    );
  } catch {
    локальные = new Set();
  }
  return локальные;
}

function читатьКэш(): Record<string, string> {
  try {
    if (!fs.existsSync(ПУТЬ_КЭША)) return {};
    const данные = JSON.parse(fs.readFileSync(ПУТЬ_КЭША, "utf8")) as Record<string, string>;
    return данные && typeof данные === "object" ? данные : {};
  } catch {
    return {};
  }
}

function писатьКэш(данные: Record<string, string>) {
  fs.mkdirSync(path.dirname(ПУТЬ_КЭША), { recursive: true });
  fs.writeFileSync(ПУТЬ_КЭША, JSON.stringify(данные, null, 2), "utf8");
}

function кэш(): Record<string, string> {
  if (!кэшПамять) кэшПамять = читатьКэш();
  return кэшПамять;
}

function запомнить(база: string, url: string) {
  const данные = кэш();
  данные[база] = url;
  записьКэша = записьКэша
    .then(() => {
      писатьКэш(данные);
    })
    .catch(() => undefined);
}

async function картинкаЖива(url: string): Promise<boolean> {
  try {
    const ответ = await fetch(url, {
      method: "GET",
      signal: AbortSignal.timeout(3500),
      headers: { Range: "bytes=0-128" },
    });
    const тип = ответ.headers.get("content-type") ?? "";
    return ответ.ok && тип.startsWith("image/");
  } catch {
    return false;
  }
}

async function сGecko(база: string): Promise<string> {
  try {
    const ответ = await fetch(`https://api.coingecko.com/api/v3/search?query=${encodeURIComponent(база)}`, {
      signal: AbortSignal.timeout(5000),
    });
    if (!ответ.ok) return "";
    const json = (await ответ.json()) as { coins?: { symbol?: string; thumb?: string; large?: string }[] };
    const монета = (json.coins ?? []).find((к) => String(к.symbol).toUpperCase() === база);
    return монета?.thumb || монета?.large || "";
  } catch {
    return "";
  }
}

export function базаСимвола(символ: string): string {
  return символ.replace(/-USDT$/i, "").replace(/^1000+/, "");
}

export async function найтиИконку(символ: string): Promise<string> {
  const база = базаСимвола(символ).toUpperCase();
  const код = база.toLowerCase();
  if (списокЛокальных().has(код)) return `/crypto-icons/${код}.svg`;

  const данные = кэш();
  if (Object.prototype.hasOwnProperty.call(данные, база)) return данные[база] ?? "";

  const кандидаты = [
    `https://lcw.nyc3.cdn.digitaloceanspaces.com/production/currencies/64/${код}.png`,
    `https://assets.coincap.io/assets/icons/${код}@2x.png`,
  ];
  for (const url of кандидаты) {
    if (await картинкаЖива(url)) {
      запомнить(база, url);
      return url;
    }
  }

  const gecko = await сGecko(база);
  запомнить(база, gecko);
  return gecko;
}

export function иконкаИзКэша(символ: string): string {
  const база = базаСимвола(символ).toUpperCase();
  const код = база.toLowerCase();
  if (списокЛокальных().has(код)) return `/crypto-icons/${код}.svg`;
  return кэш()[база] ?? "";
}

export function навеситьИконкиСразу<T extends { символ: string; иконка?: string }>(монеты: T[]): T[] {
  return монеты.map((монета) => ({
    ...монета,
    иконка: монета.иконка || иконкаИзКэша(монета.символ),
  }));
}

export async function навеситьИконки<T extends { символ: string; иконка?: string }>(монеты: T[]): Promise<T[]> {
  return Promise.all(
    монеты.map(async (монета) => ({
      ...монета,
      иконка: монета.иконка || (await найтиИконку(монета.символ)),
    }))
  );
}
