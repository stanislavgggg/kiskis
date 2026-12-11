import { ERROR_HTTP_STATUS, type ErrorCode } from '@kiskis/shared';

/** Доменная ошибка движка; `code` — из таблицы кодов контракта (API-слой маппит на HTTP). */
export class EngineError extends Error {
  readonly status: number;
  constructor(
    readonly code: ErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'EngineError';
    this.status = ERROR_HTTP_STATUS[code];
  }
}
