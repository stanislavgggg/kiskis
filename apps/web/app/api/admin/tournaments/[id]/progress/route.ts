import { api, json } from '@/server/http';
import { requireAdmin } from '@/server/session';
import { getTournamentProgress } from '@/server/services/admin/master';

export const dynamic = 'force-dynamic';

export const GET = api(async (ctx) => {
  await requireAdmin(ctx);
  return json(await getTournamentProgress(ctx.deps, ctx.params.id!));
});
