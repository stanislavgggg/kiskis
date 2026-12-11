import { patchMeBodySchema } from '@kiskis/shared';
import { api, json, parseBody } from '@/server/http';
import { requireUser } from '@/server/session';
import { getMe, patchMe } from '@/server/services/me';

export const dynamic = 'force-dynamic';

export const GET = api(async (ctx) => {
  const user = await requireUser(ctx);
  return json(await getMe(ctx.deps, user.id));
});

export const PATCH = api(async (ctx) => {
  const user = await requireUser(ctx);
  const body = await parseBody(ctx.req, patchMeBodySchema);
  return json(await patchMe(ctx.deps, user.id, body));
});
