import { api, json } from '@/server/http';
import { requireUser } from '@/server/session';
import { getTournamentDetail } from '@/server/services/tournaments';

export const dynamic = 'force-dynamic';

export const GET = api(async (ctx) => {
  await requireUser(ctx);
  return json(await getTournamentDetail(ctx.deps, ctx.params.id!));
});
