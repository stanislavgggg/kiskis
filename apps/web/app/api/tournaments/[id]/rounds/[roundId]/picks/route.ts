import { roundPicksQuerySchema } from '@kiskis/shared';
import { api, parseQuery } from '@/server/http';
import { getRoundPicks } from '@/server/live/grid';

export const dynamic = 'force-dynamic';

/** Пики игроков раунда: после `lockAt` (SPEC §11.2 п.7), до — пустой список. */
export const GET = api(async (ctx) => {
  const query = parseQuery(ctx.req, roundPicksQuerySchema);
  const userId = await ctx.deps.getSessionUserId(ctx.req);
  const body = await getRoundPicks(ctx.deps, ctx.params.id!, ctx.params.roundId!, query, userId);
  return Response.json(body, { headers: { 'Cache-Control': 'no-store' } });
});
