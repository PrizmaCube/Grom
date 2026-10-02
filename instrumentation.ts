/** Скальпер страницу только показывает. Сервер Отката сам поднимает торговый процесс. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.ПРОЕКТ !== "откат") return;
  const { запуститьБота } = await import("./библиотека/процесс-бота");
  запуститьБота("demo");
}
