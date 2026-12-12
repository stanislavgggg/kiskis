import { ApiError, errorResponse, isSimulatorEnabled, type AppEnv } from '@kiskis/shared';
import type { User } from '@kiskis/db';
import { api, type ApiContext } from '../http';
import { requireAdmin } from '../session';
import type { SimulatorControl } from '../deps';
import { clearPublicCache } from '../public-cache';

/** Симулятор открыт только при APP_ENV = staging|preview (fail-closed: пусто/опечатка/production — закрыт). */
export function simulatorEnabled(): boolean {
  return isSimulatorEnabled(process.env.APP_ENV as AppEnv);
}

/**
 * Обёртка роутов `/api/staging/simulator/*` (API_CONTRACT §7).
 * Вне staging|preview — 404 **до** чтения сессии и зависимостей (роут «не существует»); иначе — только админ (403 для остальных).
 */
export function simApi(fn: (ctx: ApiContext, admin: User) => Promise<Response>) {
  const handler = api(async (ctx) => {
    const admin = await requireAdmin(ctx);
    try {
      return await fn(ctx, admin);
    } finally {
      // Мутации симулятора (seed, clock, result, settle, provider/*) сразу видны на главной (§4.1).
      if (ctx.req.method !== 'GET') clearPublicCache();
    }
  });
  return (...args: Parameters<typeof handler>): Promise<Response> =>
    simulatorEnabled()
      ? handler(...args)
      : Promise.resolve(errorResponse('NOT_FOUND', 'Not found'));
}

export function simulatorOf(ctx: ApiContext): SimulatorControl {
  if (!ctx.deps.simulator) throw new ApiError('NOT_FOUND', 'Not found');
  return ctx.deps.simulator;
}
