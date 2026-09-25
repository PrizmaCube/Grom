import type { МозгЛог } from "./картина";

const последнийКлюч = new Map<string, string>();
const последнийТик = new Map<string, number>();

/** Пишет рассуждения мозга в данные/мозг.jsonl (через API). */
export function отправитьЛогМозга(лог: МозгЛог | null | undefined) {
  if (!лог || typeof window === "undefined") return;
  const символ = лог.символ || "?";
  const ключ = `${лог.текст}|${лог.стена}|${лог.ур}|${лог.пл}|${лог.свежийСтакан ? 1 : 0}`;
  const сейчас = Date.now();
  if (последнийКлюч.get(символ) === ключ && сейчас - (последнийТик.get(символ) ?? 0) < 2500) return;
  if (сейчас - (последнийТик.get(символ) ?? 0) < 700 && последнийКлюч.get(символ) === ключ) return;
  последнийКлюч.set(символ, ключ);
  последнийТик.set(символ, сейчас);
  void fetch("/api/mozg-log", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(лог),
    keepalive: true,
  }).catch(() => {
    /* лог не критичен */
  });
}
