'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { AdminApiError } from './api';

export interface AsyncState<T> {
  data: T | null;
  error: AdminApiError | null;
  loading: boolean;
  reload: () => void;
}

/** Загрузка данных с перезагрузкой; устойчива к гонкам (устаревшие ответы отбрасываются). */
export function useAsync<T>(fn: () => Promise<T>, deps: unknown[]): AsyncState<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<AdminApiError | null>(null);
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);
  const seq = useRef(0);
  const run = useCallback(fn, deps);
  useEffect(() => {
    const id = ++seq.current;
    setLoading(true);
    run()
      .then((d) => {
        if (id !== seq.current) return;
        setData(d);
        setError(null);
      })
      .catch((e: unknown) => {
        if (id !== seq.current) return;
        setError(e instanceof AdminApiError ? e : new AdminApiError('UNKNOWN', 0));
      })
      .finally(() => {
        if (id === seq.current) setLoading(false);
      });
  }, [run, tick]);
  return { data, error, loading, reload: () => setTick((n) => n + 1) };
}
