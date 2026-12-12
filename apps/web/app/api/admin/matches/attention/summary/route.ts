import { api, json } from '@/server/http';
import { requireAdmin } from '@/server/session';
import { attentionSummary } from '@/server/services/admin/matchCenter';

export const dynamic = 'force-dynamic';

export const GET = api(async (ctx) => {
  await requireAdmin(ctx);
  return json(await attentionSummary(ctx.deps));
});
