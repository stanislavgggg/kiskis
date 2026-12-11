import { adminRoundCreateSchema } from '@kiskis/shared';
import { api, json, parseBody } from '@/server/http';
import { requireAdmin } from '@/server/session';
import { createRound, listRounds } from '@/server/services/admin/rounds';

export const dynamic = 'force-dynamic';

export const GET = api(async (ctx) => {
  await requireAdmin(ctx);
  return json(await listRounds(ctx.deps, ctx.params.id!));
});

export const POST = api(async (ctx) => {
  const admin = await requireAdmin(ctx);
  const body = await parseBody(ctx.req, adminRoundCreateSchema);
  return json(await createRound(ctx.deps, admin.id, ctx.params.id!, body), 201);
});
