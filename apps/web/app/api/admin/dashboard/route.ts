import { api, json } from '@/server/http';
import { requireAdmin } from '@/server/session';
import { getDashboard } from '@/server/services/admin/dashboard';

export const dynamic = 'force-dynamic';

export const GET = api(async (ctx) => {
  await requireAdmin(ctx);
  return json(await getDashboard(ctx.deps));
});
