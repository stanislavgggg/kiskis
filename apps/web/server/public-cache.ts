import type { Clock } from '@kiskis/shared';

/**
 * Серверный кеш тел ответов публичных эндпоинтов (API_CONTRACT §4.1). In-memory, на процесс web.
 * Запись устаревает по реальному времени (TTL) и по `Clock`: если часы ушли от момента расчёта
 * больше чем на TTL в любую сторону (сдвиг симулятора) — пересчёт.
 */
interface Entry {
  value: unknown;
  storedAtReal: number;
  computedAtClock: number;
}

const store = new Map<string, Entry>();
const inflight = new Map<string, Promise<unknown>>();

export async function cached<T>(
  clock: Clock,
  key: string,
  ttlSeconds: number,
  compute: () => Promise<T>,
  /** Дополнительная проверка пригодности записи (напр. lockAt уже прошёл). */
  isUsable: (value: T, now: Date) => boolean = () => true,
): Promise<T> {
  const ttlMs = ttlSeconds * 1000;
  const now = clock.now();
  const hit = store.get(key);
  if (
    hit &&
    Date.now() - hit.storedAtReal <= ttlMs &&
    Math.abs(now.getTime() - hit.computedAtClock) <= ttlMs &&
    isUsable(hit.value as T, now)
  ) {
    return hit.value as T;
  }
  const pending = inflight.get(key);
  if (pending) return pending as Promise<T>;
  const p = (async () => {
    try {
      const value = await compute();
      store.set(key, { value, storedAtReal: Date.now(), computedAtClock: now.getTime() });
      return value;
    } finally {
      inflight.delete(key);
    }
  })();
  inflight.set(key, p);
  return p;
}

/** Сброс кеша: вызывается мутирующими эндпоинтами симулятора и тестами. */
export function clearPublicCache(): void {
  store.clear();
  inflight.clear();
}
