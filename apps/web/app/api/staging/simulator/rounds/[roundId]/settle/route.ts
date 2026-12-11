import { json } from '@/server/http';
import { simApi } from '@/server/simulator/http';
import { settleRoundNow } from '@/server/simulator/service';

export const dynamic = 'force-dynamic';

export const POST = simApi(async (ctx) =>
  json(await settleRoundNow(ctx.deps, ctx.params.roundId!)),
);
