import { api, json } from '@/server/http';
import { requireAdmin } from '@/server/session';
import { cancelMatch } from '@/server/services/admin/matches';

export const dynamic = 'force-dynamic';

export const POST = api(async (ctx) => {
  const admin = await requireAdmin(ctx);
  return json(await cancelMatch(ctx.deps, admin.id, ctx.params.id!));
});
