import { simulatorClockBodySchema } from '@kiskis/shared';
import { json, parseBody } from '@/server/http';
import { simApi, simulatorOf } from '@/server/simulator/http';
import { setClock } from '@/server/simulator/service';

export const dynamic = 'force-dynamic';

export const POST = simApi(async (ctx) => {
  const body = await parseBody(ctx.req, simulatorClockBodySchema);
  return json(await setClock(ctx.deps, simulatorOf(ctx), body));
});
