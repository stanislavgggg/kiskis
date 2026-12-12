import { publicEmptyQuerySchema } from '@kiskis/shared';
import { api, json, parseQuery } from '@/server/http';
import { getLeaderboardTop } from '@/server/services/public-home';

export const dynamic = 'force-dynamic';

// Без сессии (API_CONTRACT §4.1); кеш — на сервере, HTTP — no-store.
export const GET = api(async (ctx) => {
  parseQuery(ctx.req, publicEmptyQuerySchema);
  return json(await getLeaderboardTop(ctx.deps), 200, { 'Cache-Control': 'no-store' });
});
