import { errorResponseSchema } from '@kiskis/shared';

/** Ошибка admin API: `code` — error.code контракта (или NETWORK / UNKNOWN), `status` — HTTP. */
export class AdminApiError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
    message?: string,
  ) {
    super(message ?? code);
    this.name = 'AdminApiError';
  }
}

type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';

/** Единая точка вызова `/api/admin/*` (только эндпоинты из API_CONTRACT §6). */
export async function adminFetch<T>(
  path: string,
  opts: {
    method?: Method;
    body?: unknown;
    query?: Record<string, string | number | undefined | null>;
  } = {},
): Promise<T> {
  const url = new URL(path, window.location.origin);
  for (const [k, v] of Object.entries(opts.query ?? {})) {
    if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
  }
  let res: Response;
  try {
    res = await fetch(url, {
      method: opts.method ?? 'GET',
      headers: opts.body !== undefined ? { 'content-type': 'application/json' } : undefined,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      credentials: 'same-origin',
    });
  } catch {
    throw new AdminApiError('NETWORK', 0);
  }
  return parseResponse<T>(res);
}

export async function parseResponse<T>(res: Response): Promise<T> {
  if (res.ok) {
    if (res.status === 204) return undefined as T;
    return (await res.json()) as T;
  }
  let parsed: unknown = null;
  try {
    parsed = await res.json();
  } catch {
    /* тело не JSON */
  }
  const r = errorResponseSchema.safeParse(parsed);
  if (r.success) throw new AdminApiError(r.data.error.code, res.status, r.data.error.message);
  const raw = (parsed as { error?: { code?: string; message?: string } } | null)?.error;
  throw new AdminApiError(raw?.code ?? 'UNKNOWN', res.status, raw?.message);
}

/** Загрузка логотипа: multipart, поле `file` (POST /api/admin/uploads/logo). */
export async function uploadLogo(file: File): Promise<string> {
  const fd = new FormData();
  fd.set('file', file);
  let res: Response;
  try {
    res = await fetch('/api/admin/uploads/logo', { method: 'POST', body: fd });
  } catch {
    throw new AdminApiError('NETWORK', 0);
  }
  return (await parseResponse<{ url: string }>(res)).url;
}

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}
