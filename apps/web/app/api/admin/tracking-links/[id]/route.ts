import { adminTrackingLinkPatchSchema } from '@kiskis/shared';
import { api, json, parseBody } from '@/server/http';
import { requireAdmin } from '@/server/session';
import { deleteTrackingLink, patchTrackingLink } from '@/server/services/admin/trackingLinks';

export const dynamic = 'force-dynamic';

export const PATCH = api(async (ctx) => {
  const admin = await requireAdmin(ctx);
  const body = await parseBody(ctx.req, adminTrackingLinkPatchSchema);
  return json(await patchTrackingLink(ctx.deps, admin.id, ctx.params.id!, body));
});

export const DELETE = api(async (ctx) => {
  const admin = await requireAdmin(ctx);
  return json(await deleteTrackingLink(ctx.deps, admin.id, ctx.params.id!));
});
