'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { ZodType, ZodTypeDef } from 'zod';
import { apiFetch, ApiClientError } from './client';

export interface UseApiState<T> {
  data: T | null;
  error: ApiClientError | null;
  loading: boolean;
  /** Смещение серверных часов относительно клиентских (серверное минус локальное), мс. */
  clockOffset: number;
  reload: () => void;
}

/** GET-запрос с загрузкой/ошибкой/повтором. `path = null` — не запрашивать. */
export function useApi<T>(
  path: string | null,
  schema: ZodType<T, ZodTypeDef, unknown>,
): UseApiState<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<ApiClientError | null>(null);
  const [loading, setLoading] = useState(path !== null);
  const [clockOffset, setClockOffset] = useState(0);
  const [nonce, setNonce] = useState(0);
  const schemaRef = useRef(schema);

  useEffect(() => {
    if (path === null) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    apiFetch(path, schemaRef.current)
      .then((r) => {
        if (cancelled) return;
        setData(r.data);
        if (r.serverNow !== null) setClockOffset(r.serverNow - Date.now());
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        setError(e instanceof ApiClientError ? e : new ApiClientError('UNKNOWN', 0));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [path, nonce]);

  const reload = useCallback(() => setNonce((n) => n + 1), []);
  return { data, error, loading, clockOffset, reload };
}
