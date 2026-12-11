import { adminPayoutsQuerySchema } from '@kiskis/shared';
import { api, json, parseQuery } from '@/server/http';
import { requireAdmin } from '@/server/session';
import { listPayouts } from '@/server/services/admin/payouts';

export const dynamic = 'force-dynamic';

export const GET = api(async (ctx) => {
  await requireAdmin(ctx);
  return json(await listPayouts(ctx.deps, parseQuery(ctx.req, adminPayoutsQuerySchema)));
});
