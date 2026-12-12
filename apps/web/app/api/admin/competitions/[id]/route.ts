import { adminCompetitionPatchSchema } from '@kiskis/shared';
import { api, json, parseBody } from '@/server/http';
import { requireAdmin } from '@/server/session';
import { patchCompetition } from '@/server/services/admin/competitions';

export const dynamic = 'force-dynamic';

export const PATCH = api(async (ctx) => {
  const admin = await requireAdmin(ctx);
  const body = await parseBody(ctx.req, adminCompetitionPatchSchema);
  return json(await patchCompetition(ctx.deps, admin.id, ctx.params.id!, body));
});
