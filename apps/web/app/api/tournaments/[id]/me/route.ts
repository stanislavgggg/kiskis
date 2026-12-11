import { api, json } from '@/server/http';
import { requireUser } from '@/server/session';
import { getMyEntry } from '@/server/services/tournaments';

export const dynamic = 'force-dynamic';

export const GET = api(async (ctx) => {
  const user = await requireUser(ctx);
  return json(await getMyEntry(ctx.deps, user.id, ctx.params.id!));
});
