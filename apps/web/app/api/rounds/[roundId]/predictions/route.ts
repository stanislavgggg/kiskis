import { putPredictionsBodySchema } from '@kiskis/shared';
import { api, json, parseBody } from '@/server/http';
import { requireActivePlayer } from '@/server/session';
import { putPredictions } from '@/server/services/predictions';

export const dynamic = 'force-dynamic';

export const PUT = api(async (ctx) => {
  const user = await requireActivePlayer(ctx);
  const body = await parseBody(ctx.req, putPredictionsBodySchema);
  return json(await putPredictions(ctx.deps, user.id, ctx.params.roundId!, body));
});
