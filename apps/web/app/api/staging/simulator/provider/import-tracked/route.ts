import { json } from '@/server/http';
import { simApi } from '@/server/simulator/http';
import { importTrackedNow } from '@/server/simulator/service';

export const dynamic = 'force-dynamic';

export const POST = simApi(async (ctx) => json(await importTrackedNow(ctx.deps)));
