import { adminMatchRescheduleSchema } from '@kiskis/shared';
import { api, json, parseBody } from '@/server/http';
import { requireAdmin } from '@/server/session';
import { rescheduleMatch } from '@/server/services/admin/matches';

export const dynamic = 'force-dynamic';

export const POST = api(async (ctx) => {
  const admin = await requireAdmin(ctx);
  const body = await parseBody(ctx.req, adminMatchRescheduleSchema);
  return json(await rescheduleMatch(ctx.deps, admin.id, ctx.params.id!, body.startsAt));
});
