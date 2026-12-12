import { simulatorProviderCompetitionSchema } from '@kiskis/shared';
import { json, parseBody } from '@/server/http';
import { simApi } from '@/server/simulator/http';
import { putCompetition } from '@/server/simulator/service';

export const dynamic = 'force-dynamic';

export const PUT = simApi(async (ctx) => {
  const body = await parseBody(ctx.req, simulatorProviderCompetitionSchema);
  return json(await putCompetition(ctx.deps, ctx.params.externalId!, body));
});
