import { ZodError, type ZodType, type ZodTypeDef } from 'zod';
import { Prisma } from '@kiskis/db';
import { EngineError, ProviderError } from '@kiskis/engine';
import { ApiError, SERVER_NOW_HEADER, errorResponse } from '@kiskis/shared';
import { getDeps, type Deps } from './deps';
import { collectLive, flushLive } from './live/collect';

export interface ApiContext {
  req: Request;
  params: Record<string, string>;
  deps: Deps;
}

type RouteCtx = { params: Promise<Record<string, string>> };

/** Оборачивает Route Handler: Deps, params, единый формат ошибок контракта, без 500 на доменных ошибках. */
export function api(fn: (c: ApiContext) => Promise<Response>) {
  return async (req: Request, routeCtx: RouteCtx): Promise<Response> => {
    let deps: Deps | null = null;
    let res: Response;
    try {
      const params = (await routeCtx.params) ?? {};
      deps = await getDeps();
      const { value, items } = await collectLive(() => fn({ req, params, deps: deps! }));
      res = value;
      // Live-сигналы — только после успешного ответа, т.е. после коммита транзакций обработчика.
      if (res.status < 400) await flushLive(deps, items);
    } catch (e) {
      res = toErrorResponse(e);
    }
    return withServerNow(res, deps);
  };
}

/** Добавляет `X-Server-Now` = Clock.now() (API_CONTRACT «Общие правила»). Нет Clock (сбой getDeps) — без заголовка. */
function withServerNow(res: Response, deps: Deps | null): Response {
  if (!deps) return res;
  const value = deps.clock.now().toISOString();
  try {
    res.headers.set(SERVER_NOW_HEADER, value);
    return res;
  } catch {
    // Заголовки immutable (напр. Response.redirect/fetch) — пересоздаём ответ.
    const headers = new Headers(res.headers);
    headers.set(SERVER_NOW_HEADER, value);
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
  }
}

export function toErrorResponse(e: unknown): Response {
  if (e instanceof ApiError) return errorResponse(e.code, e.message, e.details);
  if (e instanceof EngineError) return errorResponse(e.code, e.message);
  if (e instanceof ProviderError) {
    return errorResponse('PROVIDER_ERROR', 'Sports provider request failed');
  }
  if (e instanceof ZodError) {
    return errorResponse(
      'VALIDATION_ERROR',
      e.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '),
    );
  }
  if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2025') {
    return errorResponse('NOT_FOUND', 'Not found');
  }
  console.error('[api] unhandled error', e);
  return errorResponse('INTERNAL_ERROR', 'Internal server error');
}

export async function parseBody<T>(
  req: Request,
  schema: ZodType<T, ZodTypeDef, unknown>,
): Promise<T> {
  let json: unknown;
  try {
    json = await req.json();
  } catch {
    throw new ApiError('VALIDATION_ERROR', 'Body must be valid JSON');
  }
  const r = schema.safeParse(json);
  if (!r.success) throw new ApiError('VALIDATION_ERROR', formatIssues(r.error));
  return r.data;
}

export function parseQuery<T>(req: Request, schema: ZodType<T, ZodTypeDef, unknown>): T {
  const sp = Object.fromEntries(new URL(req.url).searchParams.entries());
  const r = schema.safeParse(sp);
  if (!r.success) throw new ApiError('VALIDATION_ERROR', formatIssues(r.error));
  return r.data;
}

function formatIssues(e: ZodError): string {
  return e.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; ');
}

export function json<T>(body: T, status = 200): Response {
  return Response.json(body, { status });
}
