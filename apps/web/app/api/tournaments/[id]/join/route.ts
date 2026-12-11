import { api, json } from '@/server/http';
import { requireActivePlayer } from '@/server/session';
import { joinTournament } from '@/server/services/tournaments';

export const dynamic = 'force-dynamic';

export const POST = api(async (ctx) => {
  const user = await requireActivePlayer(ctx);
  return json(await joinTournament(ctx.deps, user.id, ctx.params.id!));
});
