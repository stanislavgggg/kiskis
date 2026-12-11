import { adminMatchPatchSchema } from '@kiskis/shared';
import { api, json, parseBody } from '@/server/http';
import { requireAdmin } from '@/server/session';
import { patchMatch } from '@/server/services/admin/matches';

export const dynamic = 'force-dynamic';

export const PATCH = api(async (ctx) => {
  const admin = await requireAdmin(ctx);
  const body = await parseBody(ctx.req, adminMatchPatchSchema);
  return json(await patchMatch(ctx.deps, admin.id, ctx.params.id!, body));
});
