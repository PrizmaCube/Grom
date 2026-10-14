export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { запуститьДемо } = await import("./библиотека/демо-счёт");
  запуститьДемо();
}
