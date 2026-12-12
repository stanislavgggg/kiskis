import { z } from 'zod';

/** Коды ошибок API (docs/API_CONTRACT.md, «Коды ошибок»). Единственный источник строк `error.code`. */
export const ERROR_CODES = {
  VALIDATION_ERROR: 'VALIDATION_ERROR',
  UNAUTHENTICATED: 'UNAUTHENTICATED',
  FORBIDDEN: 'FORBIDDEN',
  USER_BANNED: 'USER_BANNED',
  NOT_PARTICIPANT: 'NOT_PARTICIPANT',
  NOT_FOUND: 'NOT_FOUND',
  ALREADY_JOINED: 'ALREADY_JOINED',
  ACTIVE_TOURNAMENT_EXISTS: 'ACTIVE_TOURNAMENT_EXISTS',
  TOURNAMENT_NOT_OPEN: 'TOURNAMENT_NOT_OPEN',
  INVALID_STATUS_TRANSITION: 'INVALID_STATUS_TRANSITION',
  TOURNAMENT_NOT_READY: 'TOURNAMENT_NOT_READY',
  TOO_MANY_STREAMS: 'TOO_MANY_STREAMS',
  ALREADY_PAID: 'ALREADY_PAID',
  PAYOUT_USER_BANNED: 'PAYOUT_USER_BANNED',
  DUPLICATE_CODE: 'DUPLICATE_CODE',
  TRACKING_LINK_IN_USE: 'TRACKING_LINK_IN_USE',
  DISPLAY_NAME_TAKEN: 'DISPLAY_NAME_TAKEN',
  ROUND_NOT_EDITABLE: 'ROUND_NOT_EDITABLE',
  ROUND_RESETTLE_FORBIDDEN: 'ROUND_RESETTLE_FORBIDDEN',
  ROUND_LOCKED: 'ROUND_LOCKED',
  ENTRY_ELIMINATED: 'ENTRY_ELIMINATED',
  MATCH_NOT_IN_ROUND: 'MATCH_NOT_IN_ROUND',
  MATCH_NOT_PREDICTABLE: 'MATCH_NOT_PREDICTABLE',
  LOCK_AFTER_KICKOFF: 'LOCK_AFTER_KICKOFF',
  LOCK_IN_PAST: 'LOCK_IN_PAST',
  PICK_NOT_ALLOWED: 'PICK_NOT_ALLOWED',
  SPORT_MISMATCH: 'SPORT_MISMATCH',
  MATCH_IN_OTHER_ROUND: 'MATCH_IN_OTHER_ROUND',
  ROUND_INDEX_TAKEN: 'ROUND_INDEX_TAKEN',
  PROVIDER_ERROR: 'PROVIDER_ERROR',
  INTERNAL_ERROR: 'INTERNAL_ERROR',
} as const;

export type ErrorCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES];
export const errorCodeSchema = z.enum(Object.values(ERROR_CODES) as [ErrorCode, ...ErrorCode[]]);

/** HTTP-статус каждого кода (таблица контракта). */
export const ERROR_HTTP_STATUS: Record<ErrorCode, number> = {
  VALIDATION_ERROR: 400,
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  USER_BANNED: 403,
  NOT_PARTICIPANT: 403,
  NOT_FOUND: 404,
  ALREADY_JOINED: 409,
  ACTIVE_TOURNAMENT_EXISTS: 409,
  TOURNAMENT_NOT_OPEN: 409,
  INVALID_STATUS_TRANSITION: 409,
  TOURNAMENT_NOT_READY: 409,
  TOO_MANY_STREAMS: 429,
  ALREADY_PAID: 409,
  PAYOUT_USER_BANNED: 409,
  DUPLICATE_CODE: 409,
  TRACKING_LINK_IN_USE: 409,
  DISPLAY_NAME_TAKEN: 409,
  ROUND_NOT_EDITABLE: 409,
  ROUND_RESETTLE_FORBIDDEN: 409,
  ROUND_LOCKED: 422,
  ENTRY_ELIMINATED: 422,
  MATCH_NOT_IN_ROUND: 422,
  MATCH_NOT_PREDICTABLE: 422,
  LOCK_AFTER_KICKOFF: 422,
  LOCK_IN_PAST: 422,
  PICK_NOT_ALLOWED: 422,
  SPORT_MISMATCH: 422,
  MATCH_IN_OTHER_ROUND: 409,
  ROUND_INDEX_TAKEN: 409,
  PROVIDER_ERROR: 502,
  INTERNAL_ERROR: 500,
};

export const errorResponseSchema = z.object({
  error: z.object({
    code: errorCodeSchema,
    message: z.string(),
    /** Структурированные подробности (напр. `blockers` у TOURNAMENT_NOT_READY, API_CONTRACT «Коды ошибок»). */
    details: z.record(z.unknown()).optional(),
  }),
});
export type ErrorResponse = z.infer<typeof errorResponseSchema>;

/** Доменная ошибка: бросается сервисами, превращается в ответ контракта на границе HTTP. */
export class ApiError extends Error {
  readonly status: number;
  constructor(
    readonly code: ErrorCode,
    message?: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message ?? code);
    this.name = 'ApiError';
    this.status = ERROR_HTTP_STATUS[code];
  }
}

export function errorBody(
  code: ErrorCode,
  message: string,
  details?: Record<string, unknown>,
): ErrorResponse {
  return { error: { code, message, ...(details ? { details } : {}) } };
}

/** Готовый `Response` в формате ошибки контракта. */
export function errorResponse(
  code: ErrorCode,
  message?: string,
  details?: Record<string, unknown>,
): Response {
  return Response.json(errorBody(code, message ?? code, details), {
    status: ERROR_HTTP_STATUS[code],
  });
}
