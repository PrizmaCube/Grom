import type { NextConfig } from "next";

const проект = process.env.ПРОЕКТ === "откат" ? "откат" : "скальпер";

const nextConfig: NextConfig = {
  output: "standalone",
  typescript: { ignoreBuildErrors: true },
  reactStrictMode: true,
  distDir: проект === "откат" ? ".next-откат" : ".next",
  allowedDevOrigins: ["127.0.0.1"],
  env: {
    ПРОЕКТ: проект,
    NEXT_PUBLIC_ПРОЕКТ: проект,
    NEXT_PUBLIC_СКАЛЬПЕР: process.env.СКАЛЬПЕР_URL ?? "http://localhost:3000",
    NEXT_PUBLIC_ОТКАТ: process.env.ОТКАТ_URL ?? "http://localhost:3001",
  },
  async headers() {
    return [
      {
        source: "/api/potok",
        headers: [
          { key: "Cache-Control", value: "no-cache, no-transform" },
          { key: "X-Accel-Buffering", value: "no" },
        ],
      },
    ];
  },
};

export default nextConfig;
