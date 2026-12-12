import { adminRoundAddMatchesSchema } from '@kiskis/shared';
import { api, json, parseBody } from '@/server/http';
import { requireAdmin } from '@/server/session';
import { addRoundMatches } from '@/server/services/admin/rounds';

export const dynamic = 'force-dynamic';

export const POST = api(async (ctx) => {
  const admin = await requireAdmin(ctx);
  const body = await parseBody(ctx.req, adminRoundAddMatchesSchema);
  return json(await addRoundMatches(ctx.deps, admin.id, ctx.params.roundId!, body.matchIds));
});
