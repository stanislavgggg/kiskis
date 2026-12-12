import { adminCompetitionTrackSchema } from '@kiskis/shared';
import { api, json, parseBody } from '@/server/http';
import { requireAdmin } from '@/server/session';
import { trackCompetition } from '@/server/services/admin/competitions';

export const dynamic = 'force-dynamic';

export const POST = api(async (ctx) => {
  const admin = await requireAdmin(ctx);
  const body = await parseBody(ctx.req, adminCompetitionTrackSchema);
  return json(await trackCompetition(ctx.deps, admin.id, body));
});
