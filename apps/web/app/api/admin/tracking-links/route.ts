import { adminTrackingLinkCreateSchema, paginationQuerySchema } from '@kiskis/shared';
import { api, json, parseBody, parseQuery } from '@/server/http';
import { requireAdmin } from '@/server/session';
import { createTrackingLink, listTrackingLinks } from '@/server/services/admin/trackingLinks';

export const dynamic = 'force-dynamic';

export const GET = api(async (ctx) => {
  await requireAdmin(ctx);
  return json(await listTrackingLinks(ctx.deps, parseQuery(ctx.req, paginationQuerySchema)));
});

export const POST = api(async (ctx) => {
  const admin = await requireAdmin(ctx);
  const body = await parseBody(ctx.req, adminTrackingLinkCreateSchema);
  return json(await createTrackingLink(ctx.deps, admin.id, body), 201);
});
