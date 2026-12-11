/**
 * callbackUrl только как путь того же origin. Проверяется и исходная строка, и результат
 * нормализации `new URL` (`/.//evil` → `//evil`): итог не должен начинаться с `//` и содержать `\`.
 */
export function safeCallbackPath(v: string | null | undefined, fallback = '/tournaments'): string {
  if (!v || !v.startsWith('/') || v.startsWith('//')) return fallback;
  // eslint-disable-next-line no-control-regex
  if (/[\\\u0000-\u001f\u007f]/.test(v)) return fallback;
  try {
    const base = 'http://localhost';
    const u = new URL(v, base);
    if (u.origin !== base) return fallback;
    const out = u.pathname + u.search + u.hash;
    if (!out.startsWith('/') || out.startsWith('//') || /[\\\u0000-\u001f\u007f]/.test(out)) {
      return fallback;
    }
    return out;
  } catch {
    return fallback;
  }
}
