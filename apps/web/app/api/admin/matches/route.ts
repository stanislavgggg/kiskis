import { adminMatchCreateSchema, adminMatchesQuerySchema } from '@kiskis/shared';
import { api, json, parseBody, parseQuery } from '@/server/http';
import { requireAdmin } from '@/server/session';
import { createMatch, listMatches } from '@/server/services/admin/matches';

export const dynamic = 'force-dynamic';

export const GET = api(async (ctx) => {
  await requireAdmin(ctx);
  return json(await listMatches(ctx.deps, parseQuery(ctx.req, adminMatchesQuerySchema)));
});

export const POST = api(async (ctx) => {
  const admin = await requireAdmin(ctx);
  const body = await parseBody(ctx.req, adminMatchCreateSchema);
  return json(await createMatch(ctx.deps, admin.id, body), 201);
});
