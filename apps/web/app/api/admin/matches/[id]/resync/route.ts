import { ApiError, adminMatchResyncSchema } from '@kiskis/shared';
import { api, json } from '@/server/http';
import { requireAdmin } from '@/server/session';
import { resyncMatch } from '@/server/services/admin/matches';

export const dynamic = 'force-dynamic';

export const POST = api(async (ctx) => {
  const admin = await requireAdmin(ctx);
  // Тело необязательно: пустое = без снятия override.
  const raw = await ctx.req.text();
  let parsed: unknown = {};
  if (raw.trim() !== '') {
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new ApiError('VALIDATION_ERROR', 'Body must be valid JSON');
    }
  }
  const body = adminMatchResyncSchema.parse(parsed);
  return json(await resyncMatch(ctx.deps, admin.id, ctx.params.id!, body));
});
