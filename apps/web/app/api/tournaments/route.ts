import { tournamentListQuerySchema } from '@kiskis/shared';
import { api, json, parseQuery } from '@/server/http';
import { requireUser } from '@/server/session';
import { listTournaments } from '@/server/services/tournaments';

export const dynamic = 'force-dynamic';

export const GET = api(async (ctx) => {
  await requireUser(ctx);
  return json(await listTournaments(ctx.deps, parseQuery(ctx.req, tournamentListQuerySchema)));
});
