import { adminTournamentPatchSchema } from '@kiskis/shared';
import { api, json, parseBody } from '@/server/http';
import { requireAdmin } from '@/server/session';
import {
  deleteTournament,
  getTournament,
  patchTournament,
} from '@/server/services/admin/tournaments';

export const dynamic = 'force-dynamic';

export const GET = api(async (ctx) => {
  await requireAdmin(ctx);
  return json(await getTournament(ctx.deps, ctx.params.id!));
});

export const PATCH = api(async (ctx) => {
  const admin = await requireAdmin(ctx);
  const body = await parseBody(ctx.req, adminTournamentPatchSchema);
  return json(await patchTournament(ctx.deps, admin.id, ctx.params.id!, body));
});

export const DELETE = api(async (ctx) => {
  const admin = await requireAdmin(ctx);
  return json(await deleteTournament(ctx.deps, admin.id, ctx.params.id!));
});
