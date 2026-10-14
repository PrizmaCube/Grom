import pako from "pako";
import { NextRequest } from "next/server";
import { адресПотока, нормализоватьРежим } from "@/библиотека/биржа";
import { демоПодписаться } from "@/библиотека/демо-счёт";

const ЗАГОЛОВКИ_SSE = {
  "Content-Type": "text/event-stream; charset=utf-8",
  "Cache-Control": "no-cache, no-transform",
  Connection: "keep-alive",
};

/** Поток счёта demo-кошелька: те же события ORDER_TRADE_UPDATE / ACCOUNT_UPDATE, что шлёт BingX. */
function потокДемо(запрос: NextRequest): Response {
  const поток = new ReadableStream({
    start(controller) {
      const encoder = new TextEncoder();
      let закрыт = false;
      const отправить = (текст: string) => {
        if (закрыт) return;
        try {
          controller.enqueue(encoder.encode(текст));
        } catch {
          закрыт = true;
        }
      };
      const отписаться = демоПодписаться((текст) => отправить(`data: ${текст}\n\n`));
      const пульс = setInterval(() => отправить(": пульс\n\n"), 15_000);
      отправить(`data: ${JSON.stringify({ служебное: "онлайн" })}\n\n`);
      запрос.signal.addEventListener("abort", () => {
        закрыт = true;
        clearInterval(пульс);
        отписаться();
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      });
    },
  });
  return new Response(поток, { headers: ЗАГОЛОВКИ_SSE });
}

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function распаковать(данные: ArrayBuffer | Buffer | Uint8Array): string {
  const байты = данные instanceof Uint8Array ? данные : new Uint8Array(данные);
  try {
    return new TextDecoder("utf-8").decode(pako.ungzip(байты));
  } catch {
    return new TextDecoder("utf-8").decode(байты);
  }
}

function какТекст(данные: unknown): string {
  if (typeof данные === "string") return данные;
  if (данные instanceof ArrayBuffer || данные instanceof Uint8Array || Buffer.isBuffer(данные)) {
    return распаковать(данные as ArrayBuffer);
  }
  return String(данные ?? "");
}

export async function GET(запрос: NextRequest) {
  const каналы = (запрос.nextUrl.searchParams.get("каналы") ?? "")
    .split(",")
    .map((к) => к.trim())
    .filter((к) =>
      /^[A-Z0-9-]{3,24}@(ticker|trade|bookTicker|kline_(1m|5m|15m|1h)|lastPrice|markPrice|depth(5|10|20|50|100)@(200|500)ms|incrDepth)$/.test(к)
    )
    .slice(0, 40);
  const listenKey = запрос.nextUrl.searchParams.get("listenKey") ?? "";
  const режим = нормализоватьРежим(запрос.nextUrl.searchParams.get("режим"));
  if (listenKey && режим === "demo") return потокДемо(запрос);
  // Рынок (свечи, лента, стакан) — всегда реальный; счёт real — пользовательский поток BingX.
  const адрес = listenKey ? `${адресПотока()}?listenKey=${encodeURIComponent(listenKey)}` : адресПотока();

  const поток = new ReadableStream({
    start(controller) {
      const encoder = new TextEncoder();
      let закрыт = false;
      let ws: WebSocket | null = null;
      let переподключение: ReturnType<typeof setTimeout> | null = null;
      let попытка = 0;

      const отправить = (текст: string) => {
        if (закрыт) return;
        try {
          controller.enqueue(encoder.encode(`data: ${текст}\n\n`));
        } catch {
          закрыт = true;
        }
      };

      const остановить = () => {
        закрыт = true;
        if (переподключение) clearTimeout(переподключение);
        try {
          ws?.close();
        } catch {
          /* already closed */
        }
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      };

      const открыть = () => {
        if (закрыт) return;
        const сокет = new WebSocket(адрес);
        ws = сокет;
        сокет.binaryType = "arraybuffer";
        const пульс = setInterval(() => {
          if (сокет.readyState === WebSocket.OPEN) сокет.send("Ping");
        }, 5000);
        сокет.addEventListener("open", () => {
          попытка = 0;
          отправить(JSON.stringify({ служебное: "онлайн" }));
          сокет.send("Ping");
          for (const канал of каналы) {
            сокет.send(JSON.stringify({ id: crypto.randomUUID(), reqType: "sub", dataType: канал }));
          }
        });
        сокет.addEventListener("close", () => clearInterval(пульс));
        сокет.addEventListener("message", (событие) => {
          const текст = какТекст(событие.data).trim();
          if (текст === "Ping" || текст === "ping") {
            сокет.send("Pong");
            return;
          }
          if (текст === "Pong" || текст === "pong") return;
          if (текст.startsWith("{")) {
            try {
              const пакет = JSON.parse(текст) as { ping?: unknown };
              if (пакет.ping != null) {
                сокет.send(JSON.stringify({ pong: пакет.ping }));
                return;
              }
            } catch {
              /* рыночный пакет, отдаём как есть */
            }
          }
          отправить(
            текст.replace(
              /"(orderId|orderID|order_id|i)"\s*:\s*(\d{15,})/gi,
              (_всё, ключ: string, id: string) => `"${ключ}":"${id}"`
            )
          );
        });
        сокет.addEventListener("close", (событие) => {
          const код = "code" in событие ? Number((событие as CloseEvent).code) : 0;
          if (закрыт) {
            остановить();
            return;
          }
          попытка += 1;
          if (попытка === 1 || попытка % 5 === 0) console.warn(`[поток] WS закрыт code=${код}, переподключение`);
          const пауза = Math.min(20_000, 2000 * попытка);
          переподключение = setTimeout(открыть, пауза);
        });
      };

      открыть();
      запрос.signal.addEventListener("abort", остановить);
    },
  });

  return new Response(поток, { headers: ЗАГОЛОВКИ_SSE });
}
