import { adminProviderUsageQuerySchema } from '@kiskis/shared';
import { api, json, parseQuery } from '@/server/http';
import { requireAdmin } from '@/server/session';
import { providerUsage } from '@/server/services/admin/competitions';

export const dynamic = 'force-dynamic';

export const GET = api(async (ctx) => {
  await requireAdmin(ctx);
  return json(await providerUsage(ctx.deps, parseQuery(ctx.req, adminProviderUsageQuerySchema)));
});
