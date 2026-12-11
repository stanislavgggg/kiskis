import { adminAuditQuerySchema } from '@kiskis/shared';
import { api, json, parseQuery } from '@/server/http';
import { requireAdmin } from '@/server/session';
import { listAudit } from '@/server/services/admin/audit';

export const dynamic = 'force-dynamic';

export const GET = api(async (ctx) => {
  await requireAdmin(ctx);
  return json(await listAudit(ctx.deps, parseQuery(ctx.req, adminAuditQuerySchema)));
});
