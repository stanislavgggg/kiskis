import { api, json } from '@/server/http';
import { requireAdmin } from '@/server/session';
import { untrackCompetition } from '@/server/services/admin/competitions';

export const dynamic = 'force-dynamic';

export const POST = api(async (ctx) => {
  const admin = await requireAdmin(ctx);
  return json(await untrackCompetition(ctx.deps, admin.id, ctx.params.id!));
});
