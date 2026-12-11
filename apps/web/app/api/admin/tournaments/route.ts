import { adminTournamentCreateSchema, paginationQuerySchema } from '@kiskis/shared';
import { api, json, parseBody, parseQuery } from '@/server/http';
import { requireAdmin } from '@/server/session';
import { createTournament, listTournaments } from '@/server/services/admin/tournaments';

export const dynamic = 'force-dynamic';

export const GET = api(async (ctx) => {
  await requireAdmin(ctx);
  return json(await listTournaments(ctx.deps, parseQuery(ctx.req, paginationQuerySchema)));
});

export const POST = api(async (ctx) => {
  const admin = await requireAdmin(ctx);
  const body = await parseBody(ctx.req, adminTournamentCreateSchema);
  return json(await createTournament(ctx.deps, admin.id, body), 201);
});
