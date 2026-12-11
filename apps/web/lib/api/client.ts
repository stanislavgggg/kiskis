import type { ZodType, ZodTypeDef } from 'zod';
import {
  errorCodeSchema,
  SERVER_NOW_HEADER,
  serverNowHeaderSchema,
  type ErrorCode,
} from '@kiskis/shared';

/** Код ошибки клиента: код контракта либо локальный (сеть / неожиданный ответ). */
export type ClientErrorCode = ErrorCode | 'NETWORK' | 'UNKNOWN';

export class ApiClientError extends Error {
  constructor(
    readonly code: ClientErrorCode,
    readonly status: number,
    message?: string,
  ) {
    super(message ?? code);
    this.name = 'ApiClientError';
  }
}

export interface ApiResult<T> {
  data: T;
  /** Серверное время (Clock.now()) по `X-Server-Now` (epoch ms); `null`, если заголовка нет/он невалиден — смещение часов не меняется. */
  serverNow: number | null;
}

/**
 * Серверное время из `X-Server-Now` (ISO, валидируется схемой контракта). Нет заголовка или он
 * невалиден — `null`. HTTP `Date` для игровых дедлайнов не используется (API_CONTRACT, GGG-30).
 */
export function parseServerNow(headers: Headers): number | null {
  const raw = headers.get(SERVER_NOW_HEADER);
  if (!raw) return null;
  const parsed = serverNowHeaderSchema.safeParse(raw);
  if (!parsed.success) return null;
  const ms = Date.parse(parsed.data);
  return Number.isNaN(ms) ? null : ms;
}

/**
 * Единственная точка вызова API с фронта: только эндпоинты контракта, ответ валидируется
 * Zod-схемой из `packages/shared`, ошибки приводятся к `error.code` контракта.
 */
export async function apiFetch<T>(
  path: string,
  schema: ZodType<T, ZodTypeDef, unknown>,
  init?: { method?: string; body?: unknown },
): Promise<ApiResult<T>> {
  let res: Response;
  try {
    res = await fetch(path, {
      method: init?.method ?? 'GET',
      headers: init?.body !== undefined ? { 'content-type': 'application/json' } : undefined,
      body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
      cache: 'no-store',
    });
  } catch {
    throw new ApiClientError('NETWORK', 0);
  }

  const serverNow = parseServerNow(res.headers);

  let payload: unknown = null;
  try {
    payload = await res.json();
  } catch {
    payload = null;
  }

  if (!res.ok) {
    const code = errorCodeSchema.safeParse(
      (payload as { error?: { code?: unknown } } | null)?.error?.code,
    );
    throw new ApiClientError(code.success ? code.data : 'UNKNOWN', res.status);
  }

  const parsed = schema.safeParse(payload);
  if (!parsed.success) throw new ApiClientError('UNKNOWN', res.status);
  return { data: parsed.data, serverNow };
}
