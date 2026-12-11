import { ZodError, type ZodType, type ZodTypeDef } from 'zod';
import { Prisma } from '@kiskis/db';
import { EngineError, ProviderError } from '@kiskis/engine';
import { ApiError, errorResponse } from '@kiskis/shared';
import { getDeps, type Deps } from './deps';

export interface ApiContext {
  req: Request;
  params: Record<string, string>;
  deps: Deps;
}

type RouteCtx = { params: Promise<Record<string, string>> };

/** Оборачивает Route Handler: Deps, params, единый формат ошибок контракта, без 500 на доменных ошибках. */
export function api(fn: (c: ApiContext) => Promise<Response>) {
  return async (req: Request, routeCtx: RouteCtx): Promise<Response> => {
    try {
      const params = (await routeCtx.params) ?? {};
      return await fn({ req, params, deps: await getDeps() });
    } catch (e) {
      return toErrorResponse(e);
    }
  };
}

export function toErrorResponse(e: unknown): Response {
  if (e instanceof ApiError) return errorResponse(e.code, e.message);
  if (e instanceof EngineError) return errorResponse(e.code, e.message);
  if (e instanceof ProviderError) {
    // Нет кода в таблице контракта (запрос Architect): отдаём 502, чтобы не маскировать сбой провайдера под 500.
    return Response.json(
      { error: { code: 'PROVIDER_ERROR', message: 'Sports provider request failed' } },
      { status: 502 },
    );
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
  return Response.json(
    { error: { code: 'INTERNAL_ERROR', message: 'Internal server error' } },
    { status: 500 },
  );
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
