import { adminRoundMatchesBodySchema } from '@kiskis/shared';
import { api, json, parseBody } from '@/server/http';
import { requireAdmin } from '@/server/session';
import { setRoundMatches } from '@/server/services/admin/rounds';

export const dynamic = 'force-dynamic';

export const PUT = api(async (ctx) => {
  const admin = await requireAdmin(ctx);
  const body = await parseBody(ctx.req, adminRoundMatchesBodySchema);
  return json(await setRoundMatches(ctx.deps, admin.id, ctx.params.roundId!, body.matchIds));
});
