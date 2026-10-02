import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

const проект = process.env.ПРОЕКТ === "откат" ? "откат" : "скальпер";

function этоОткат(путь: string) {
  return (
    путь === "/bot" ||
    путь.startsWith("/bot/") ||
    путь === "/api/bot" ||
    путь.startsWith("/api/bot/") ||
    путь === "/api/ping" ||
    путь.startsWith("/api/ping/")
  );
}

/** Скальпер и Откат — разные серверы. Чужие адреса на этом хосте не открываются. */
export function middleware(запрос: NextRequest) {
  const путь = запрос.nextUrl.pathname;
  if (проект === "скальпер" && этоОткат(путь)) {
    return new NextResponse(null, { status: 404 });
  }
  if (проект === "откат" && !этоОткат(путь)) {
    return NextResponse.redirect(new URL("/bot", запрос.url));
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\..*).*)"],
};
