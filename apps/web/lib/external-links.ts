/** Публичные внешние ссылки футера. Пустые/невалидные значения не показываем. */
function httpUrl(v: string | undefined): string | null {
  if (!v) return null;
  try {
    const u = new URL(v);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : null;
  } catch {
    return null;
  }
}

export function externalLinks(env: Record<string, string | undefined> = process.env) {
  return {
    supportUrl: httpUrl(env.NEXT_PUBLIC_SUPPORT_URL),
    telegramUrl: httpUrl(env.NEXT_PUBLIC_TELEGRAM_URL),
  };
}
