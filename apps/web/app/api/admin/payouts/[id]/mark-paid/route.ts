import { api, json } from '@/server/http';
import { requireAdmin } from '@/server/session';
import { markPayoutPaid } from '@/server/services/admin/payouts';

export const dynamic = 'force-dynamic';

export const POST = api(async (ctx) => {
  const admin = await requireAdmin(ctx);
  return json(await markPayoutPaid(ctx.deps, admin.id, ctx.params.id!));
});
