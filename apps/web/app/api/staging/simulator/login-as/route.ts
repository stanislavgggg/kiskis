import { simulatorLoginAsBodySchema } from '@kiskis/shared';
import { parseBody } from '@/server/http';
import { simApi } from '@/server/simulator/http';
import { loginAs } from '@/server/simulator/service';

export const dynamic = 'force-dynamic';

export const POST = simApi(async (ctx) => {
  const { userId } = await parseBody(ctx.req, simulatorLoginAsBodySchema);
  const proto = ctx.req.headers.get('x-forwarded-proto') ?? new URL(ctx.req.url).protocol;
  const { body, cookie } = await loginAs(ctx.deps, userId, proto.replace(':', '') === 'https');
  const res = Response.json(body);
  res.headers.append('set-cookie', cookie);
  return res;
});
