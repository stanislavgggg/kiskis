import { publicResultsQuerySchema } from '@kiskis/shared';
import { api, json, parseQuery } from '@/server/http';
import { getResults } from '@/server/services/public-home';

export const dynamic = 'force-dynamic';

// Без сессии (API_CONTRACT §4.1); кеш — на сервере, HTTP — no-store.
export const GET = api(async (ctx) =>
  json(await getResults(ctx.deps, parseQuery(ctx.req, publicResultsQuerySchema)), 200, {
    'Cache-Control': 'no-store',
  }),
);
