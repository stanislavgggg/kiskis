'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { AdminApiError, adminFetch, type Page } from './api';

type Query = Record<string, string | number | undefined | null>;

/** Курсорный список (`?limit&cursor` → `{items,nextCursor}`) с «Load more» и сбросом при смене фильтров. */
export function usePaged<T>(path: string, query: Query, limit = 50) {
  const [items, setItems] = useState<T[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [error, setError] = useState<AdminApiError | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [tick, setTick] = useState(0);
  const seq = useRef(0);
  const qKey = JSON.stringify(query);

  useEffect(() => {
    const id = ++seq.current;
    setLoading(true);
    adminFetch<Page<T>>(path, { query: { ...(JSON.parse(qKey) as Query), limit } })
      .then((p) => {
        if (id !== seq.current) return;
        setItems(p.items);
        setNext(p.nextCursor);
        setError(null);
      })
      .catch((e: unknown) => {
        if (id !== seq.current) return;
        setError(e instanceof AdminApiError ? e : new AdminApiError('UNKNOWN', 0));
      })
      .finally(() => {
        if (id === seq.current) setLoading(false);
      });
  }, [path, qKey, limit, tick]);

  const loadMore = useCallback(async () => {
    if (!next) return;
    const id = seq.current;
    setLoadingMore(true);
    try {
      const p = await adminFetch<Page<T>>(path, {
        query: { ...(JSON.parse(qKey) as Query), limit, cursor: next },
      });
      if (id !== seq.current) return;
      setItems((cur) => [...cur, ...p.items]);
      setNext(p.nextCursor);
    } catch (e) {
      if (id === seq.current)
        setError(e instanceof AdminApiError ? e : new AdminApiError('UNKNOWN', 0));
    } finally {
      setLoadingMore(false);
    }
  }, [path, qKey, limit, next]);

  return {
    items,
    error,
    loading,
    loadingMore,
    hasMore: next !== null,
    loadMore,
    reload: () => setTick((n) => n + 1),
  };
}
