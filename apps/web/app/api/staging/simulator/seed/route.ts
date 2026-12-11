import { simulatorSeedBodySchema } from '@kiskis/shared';
import { json, parseBody } from '@/server/http';
import { simApi, simulatorOf } from '@/server/simulator/http';
import { seed } from '@/server/simulator/seed';

export const dynamic = 'force-dynamic';

export const POST = simApi(async (ctx) => {
  // Тело необязательно: пустое тело = { }.
  const hasBody = (await ctx.req.clone().text()).trim().length > 0;
  const body = hasBody ? await parseBody(ctx.req, simulatorSeedBodySchema) : {};
  return json(await seed(ctx.deps, simulatorOf(ctx), body.now));
});
