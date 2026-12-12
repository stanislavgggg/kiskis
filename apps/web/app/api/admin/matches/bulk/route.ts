import { adminMatchBulkSchema } from '@kiskis/shared';
import { api, json, parseBody } from '@/server/http';
import { requireAdmin } from '@/server/session';
import { bulkMatches } from '@/server/services/admin/matches';

export const dynamic = 'force-dynamic';

export const POST = api(async (ctx) => {
  const admin = await requireAdmin(ctx);
  const body = await parseBody(ctx.req, adminMatchBulkSchema);
  return json(await bulkMatches(ctx.deps, admin.id, body));
});
