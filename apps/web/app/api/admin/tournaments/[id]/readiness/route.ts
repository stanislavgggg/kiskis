import { api, json } from '@/server/http';
import { requireAdmin } from '@/server/session';
import { getReadiness } from '@/server/services/admin/master';

export const dynamic = 'force-dynamic';

export const GET = api(async (ctx) => {
  await requireAdmin(ctx);
  return json(await getReadiness(ctx.deps, ctx.params.id!));
});
