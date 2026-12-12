import { adminRoundPatchSchema } from '@kiskis/shared';
import { api, json, parseBody } from '@/server/http';
import { requireAdmin } from '@/server/session';
import { patchRound } from '@/server/services/admin/rounds';
import { deleteRound } from '@/server/services/admin/master';

export const dynamic = 'force-dynamic';

export const PATCH = api(async (ctx) => {
  const admin = await requireAdmin(ctx);
  const body = await parseBody(ctx.req, adminRoundPatchSchema);
  return json(await patchRound(ctx.deps, admin.id, ctx.params.roundId!, body));
});

/** Удаление раунда — только у турнира `DRAFT` (GGG-164). */
export const DELETE = api(async (ctx) => {
  const admin = await requireAdmin(ctx);
  return json(await deleteRound(ctx.deps, admin.id, ctx.params.roundId!));
});
