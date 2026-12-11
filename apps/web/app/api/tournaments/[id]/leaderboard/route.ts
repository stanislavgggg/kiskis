import { paginationQuerySchema } from '@kiskis/shared';
import { api, json, parseQuery } from '@/server/http';
import { requireUser } from '@/server/session';
import { getLeaderboard } from '@/server/services/leaderboard';

export const dynamic = 'force-dynamic';

export const GET = api(async (ctx) => {
  await requireUser(ctx);
  return json(
    await getLeaderboard(ctx.deps, ctx.params.id!, parseQuery(ctx.req, paginationQuerySchema)),
  );
});
