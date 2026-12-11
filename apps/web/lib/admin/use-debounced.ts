'use client';

import { useEffect, useState } from 'react';

/** Значение с задержкой — чтобы текстовые фильтры не слали запрос на каждый символ. */
export function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  const key = JSON.stringify(value);
  useEffect(() => {
    const id = setTimeout(() => setV(JSON.parse(key) as T), ms);
    return () => clearTimeout(id);
  }, [key, ms]);
  return v;
}
