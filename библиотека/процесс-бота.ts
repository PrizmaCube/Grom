/**
 * Процесс Отката: запуск и остановка отдельного node-процесса, статус по pid и пульсу.
 * Сам по себе не стартует вместе со скальпером и сервером — только по кнопке на /bot.
 */
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { путиБота, писатьJson, читатьJson, type РежимБота, type СтатусБота } from "@/бот/учёт";

type ЗаписьПроцесса = { pid: number; запущен: number; желаемо: boolean };

/** Пульс бот пишет раз в минуту; дольше 3 минут без пульса — считаем, что завис. */
const ПУЛЬС_ЖИВ_МС = 3 * 60_000;

function живPid(pid: number): boolean {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (е) {
    return (е as NodeJS.ErrnoException).code === "EPERM";
  }
}

export type СостояниеПроцесса = {
  работает: boolean;
  pid: number;
  запущен: number;
  желаемо: boolean;
  статус: СтатусБота | null;
  пульсСвежий: boolean;
};

export function состояниеПроцесса(режим: РежимБота): СостояниеПроцесса {
  const п = путиБота(режим);
  const запись = читатьJson<ЗаписьПроцесса>(п.процесс, { pid: 0, запущен: 0, желаемо: false });
  const статус = читатьJson<СтатусБота | null>(п.статус, null);
  const работает = живPid(запись.pid);
  // pid в записи — загрузчик tsx, пульс пишет его дочерний процесс, поэтому сверяем время запуска.
  const пульсСвежий = Boolean(
    работает && статус && статус.запущен >= запись.запущен - 5_000 && Date.now() - статус.пульс < ПУЛЬС_ЖИВ_МС
  );
  return { работает, pid: запись.pid, запущен: запись.запущен, желаемо: запись.желаемо, статус, пульсСвежий };
}

export function запуститьБота(режим: РежимБота): СостояниеПроцесса {
  const сейчас = состояниеПроцесса(режим);
  if (сейчас.работает) return сейчас;
  const п = путиБота(режим);
  fs.mkdirSync(п.папка, { recursive: true });
  fs.rmSync(п.флагСтоп, { force: true });
  const cli = path.join(process.cwd(), "node_modules", "tsx", "dist", "cli.mjs");
  if (!fs.existsSync(cli)) throw new Error("Нет node_modules/tsx — выполни npm i -D tsx");
  const вывод = fs.openSync(п.вывод, "a");
  fs.writeSync(вывод, `\n===== запуск ${new Date().toISOString()} (${режим}) =====\n`);
  const аргументы = [cli, path.join("бот", "бот.ts"), ...(режим === "live" ? ["--live"] : [])];
  const ребёнок = spawn(process.execPath, аргументы, {
    cwd: process.cwd(),
    env: process.env,
    detached: true,
    windowsHide: true,
    stdio: ["ignore", вывод, вывод],
  });
  ребёнок.unref();
  fs.closeSync(вывод);
  писатьJson(п.процесс, { pid: ребёнок.pid ?? 0, запущен: Date.now(), желаемо: true } satisfies ЗаписьПроцесса);
  return состояниеПроцесса(режим);
}

function убитьДерево(pid: number) {
  if (!pid) return;
  if (process.platform === "win32") spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], { windowsHide: true });
  else {
    try {
      process.kill(-pid, "SIGTERM");
    } catch {
      /* уже нет */
    }
  }
}

/** Мягкая остановка через флаг (бот доделывает шаг и выходит), через 15 с — принудительно. */
export async function остановитьБота(режим: РежимБота): Promise<СостояниеПроцесса> {
  const п = путиБота(режим);
  const запись = читатьJson<ЗаписьПроцесса>(п.процесс, { pid: 0, запущен: 0, желаемо: false });
  писатьJson(п.процесс, { ...запись, желаемо: false });
  if (!живPid(запись.pid)) return состояниеПроцесса(режим);
  fs.writeFileSync(п.флагСтоп, String(Date.now()));
  for (let k = 0; k < 30 && живPid(запись.pid); k += 1) await new Promise((r) => setTimeout(r, 500));
  if (живPid(запись.pid)) убитьДерево(запись.pid);
  fs.rmSync(п.флагСтоп, { force: true });
  return состояниеПроцесса(режим);
}

export function запроситьПереотбор(режим: РежимБота) {
  fs.writeFileSync(путиБота(режим).флагОтбор, String(Date.now()));
}
