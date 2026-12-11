import { simulatorProviderFixtureSchema } from '@kiskis/shared';
import { json, parseBody } from '@/server/http';
import { simApi } from '@/server/simulator/http';
import { putFixture } from '@/server/simulator/service';

export const dynamic = 'force-dynamic';

export const PUT = simApi(async (ctx) => {
  const body = await parseBody(ctx.req, simulatorProviderFixtureSchema);
  return json(await putFixture(ctx.deps, ctx.params.externalId!, body));
});
