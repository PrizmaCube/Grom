/** Телефон/планшет с пальцем вместо мыши: терминал там работает только в горизонтальном положении. */
export function сенсорныйЭкран(): boolean {
  if (typeof window === "undefined") return false;
  return window.matchMedia("(hover: none) and (pointer: coarse)").matches && Math.min(window.screen.width, window.screen.height) <= 600;
}

type ОриентацияСЗамком = ScreenOrientation & { lock?: (o: string) => Promise<void>; unlock?: () => void };

/**
 * Полный экран + горизонталь. Вызывать прямо из нажатия: браузер разрешает это только по жесту.
 * Android Chrome повернёт сам; iOS Safari замок не умеет — там подсказка «поверните телефон».
 */
export async function войтиГоризонтально(): Promise<void> {
  if (!сенсорныйЭкран()) return;
  const корень = document.documentElement as HTMLElement & { webkitRequestFullscreen?: () => Promise<void> };
  try {
    if (!document.fullscreenElement) {
      if (корень.requestFullscreen) await корень.requestFullscreen({ navigationUI: "hide" });
      else await корень.webkitRequestFullscreen?.();
    }
  } catch {
    /* браузер не дал — работаем в обычном окне */
  }
  try {
    await (screen.orientation as ОриентацияСЗамком | undefined)?.lock?.("landscape");
  } catch {
    /* замок ориентации не поддержан — покажем подсказку */
  }
}

export async function выйтиИзГоризонта(): Promise<void> {
  try {
    (screen.orientation as ОриентацияСЗамком | undefined)?.unlock?.();
  } catch {
    /* нечего снимать */
  }
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
  } catch {
    /* уже вышли */
  }
}
