import { adminMatchesDaysQuerySchema } from '@kiskis/shared';
import { api, json, parseQuery } from '@/server/http';
import { requireAdmin } from '@/server/session';
import { listMatchDays } from '@/server/services/admin/matchCenter';

export const dynamic = 'force-dynamic';

export const GET = api(async (ctx) => {
  await requireAdmin(ctx);
  return json(await listMatchDays(ctx.deps, parseQuery(ctx.req, adminMatchesDaysQuerySchema)));
});
