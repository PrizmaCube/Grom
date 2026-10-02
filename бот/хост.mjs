/**
 * Отдельный сервер Отката. Не поднимает скальпер.
 * npm run откат
 * Другой компьютер: ХОСТ=0.0.0.0 ПОРТ=3001 СКАЛЬПЕР_URL=http://адрес-скальпера:3000 node бот/хост.mjs
 */
import { spawn, spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const корень = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const порт = process.env.ПОРТ ?? "3001";
const хост = process.env.ХОСТ ?? "0.0.0.0";
const env = {
  ...process.env,
  ПРОЕКТ: "откат",
  СКАЛЬПЕР_URL: process.env.СКАЛЬПЕР_URL ?? "http://localhost:3000",
  ОТКАТ_URL: process.env.ОТКАТ_URL ?? `http://localhost:${порт}`,
};
const next = path.join(корень, "node_modules", "next", "dist", "bin", "next");
const tsx = path.join(корень, "node_modules", "tsx", "dist", "cli.mjs");

function остановитьТорговлю() {
  spawnSync(process.execPath, [tsx, path.join("бот", "стоп-процесс.ts")], {
    cwd: корень,
    env,
    stdio: "inherit",
  });
}

const ребёнок = spawn(process.execPath, [next, "dev", "--turbopack", "-H", хост, "-p", порт], {
  cwd: корень,
  env,
  stdio: "inherit",
});
ребёнок.on("exit", (код) => {
  остановитьТорговлю();
  process.exit(код ?? 0);
});
