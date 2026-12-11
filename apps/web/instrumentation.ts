/** Валидация env (Zod) при старте серверного кода — падаем сразу, а не на первом запросе. */
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { loadConfig } = await import('@kiskis/shared');
    loadConfig();
  }
}
