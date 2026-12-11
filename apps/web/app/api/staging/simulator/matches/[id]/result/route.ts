import { simulatorResultBodySchema } from '@kiskis/shared';
import { json, parseBody } from '@/server/http';
import { simApi } from '@/server/simulator/http';
import { forceMatchResult } from '@/server/simulator/service';

export const dynamic = 'force-dynamic';

export const POST = simApi(async (ctx, admin) => {
  const body = await parseBody(ctx.req, simulatorResultBodySchema);
  return json(await forceMatchResult(ctx.deps, admin.id, ctx.params.id!, body));
});
