/** Обратный слеш и управляющие символы (код < 0x20, 0x7f). */
function hasUnsafeChars(v: string): boolean {
  for (const ch of v) {
    const c = ch.charCodeAt(0);
    if (ch === '\\' || c < 0x20 || c === 0x7f) return true;
  }
  return false;
}

/**
 * callbackUrl только как путь того же origin. Проверяется и исходная строка, и результат
 * нормализации `new URL` (`/.//evil` → `//evil`): итог не должен начинаться с `//` и содержать `\`.
 */
export function safeCallbackPath(v: string | null | undefined, fallback = '/tournaments'): string {
  if (!v || !v.startsWith('/') || v.startsWith('//')) return fallback;
  if (hasUnsafeChars(v)) return fallback;
  try {
    const base = 'http://localhost';
    const u = new URL(v, base);
    if (u.origin !== base) return fallback;
    const out = u.pathname + u.search + u.hash;
    if (!out.startsWith('/') || out.startsWith('//') || hasUnsafeChars(out)) {
      return fallback;
    }
    return out;
  } catch {
    return fallback;
  }
}
