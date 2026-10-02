import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Откат",
  description: "Часовая корзина: откат к EMA50 по тренду на отобранных монетах BingX",
};

export default function BotLayout({ children }: { children: ReactNode }) {
  return children;
}
