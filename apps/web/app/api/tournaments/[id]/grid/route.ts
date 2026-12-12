import { api } from '@/server/http';
import { getTournamentGrid } from '@/server/live/grid';

export const dynamic = 'force-dynamic';

/** Снимок сетки турнира (API_CONTRACT §2.1). Сессия не обязательна; ответ персональный — без кеша. */
export const GET = api(async (ctx) => {
  const userId = await ctx.deps.getSessionUserId(ctx.req);
  const body = await getTournamentGrid(ctx.deps, ctx.params.id!, userId);
  return Response.json(body, { headers: { 'Cache-Control': 'no-store' } });
});

