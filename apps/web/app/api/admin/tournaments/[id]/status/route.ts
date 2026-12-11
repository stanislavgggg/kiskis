import { adminTournamentStatusBodySchema } from '@kiskis/shared';
import { api, json, parseBody } from '@/server/http';
import { requireAdmin } from '@/server/session';
import { setTournamentStatus } from '@/server/services/admin/tournaments';

export const dynamic = 'force-dynamic';

export const POST = api(async (ctx) => {
  const admin = await requireAdmin(ctx);
  const body = await parseBody(ctx.req, adminTournamentStatusBodySchema);
  return json(await setTournamentStatus(ctx.deps, admin.id, ctx.params.id!, body.status));
});
