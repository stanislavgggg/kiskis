import { json } from '@/server/http';
import { simApi, simulatorOf } from '@/server/simulator/http';
import { resetClock } from '@/server/simulator/service';

export const dynamic = 'force-dynamic';

export const POST = simApi(async (ctx) => json(await resetClock(ctx.deps, simulatorOf(ctx))));
