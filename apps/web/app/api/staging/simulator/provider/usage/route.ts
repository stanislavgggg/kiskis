import { simulatorProviderUsageBodySchema } from '@kiskis/shared';
import { json, parseBody } from '@/server/http';
import { simApi } from '@/server/simulator/http';
import { putProviderUsage } from '@/server/simulator/service';

export const dynamic = 'force-dynamic';

export const PUT = simApi(async (ctx) => {
  const body = await parseBody(ctx.req, simulatorProviderUsageBodySchema);
  return json(await putProviderUsage(ctx.deps, body));
});
