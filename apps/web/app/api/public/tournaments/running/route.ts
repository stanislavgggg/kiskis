import { publicRunningTournamentsQuerySchema } from '@kiskis/shared';
import { api, json, parseQuery } from '@/server/http';
import { getRunningTournaments } from '@/server/services/public-home';

export const dynamic = 'force-dynamic';

// Без сессии (API_CONTRACT §4.1, GGG-162); кеш — на сервере, HTTP — no-store.
export const GET = api(async (ctx) =>
  json(
    await getRunningTournaments(ctx.deps, parseQuery(ctx.req, publicRunningTournamentsQuerySchema)),
    200,
    { 'Cache-Control': 'no-store' },
  ),
);
