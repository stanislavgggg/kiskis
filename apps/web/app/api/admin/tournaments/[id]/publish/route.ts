import { adminTournamentPublishBodySchema, ApiError } from '@kiskis/shared';
import { api, json } from '@/server/http';
import { requireAdmin } from '@/server/session';
import { publishTournament } from '@/server/services/admin/master';

export const dynamic = 'force-dynamic';

export const POST = api(async (ctx) => {
  const admin = await requireAdmin(ctx);
  // Тело пустое или `{}` (adminTournamentPublishBodySchema, .strict()).
  const raw = await ctx.req.text();
  let parsed: unknown = {};
  if (raw.trim() !== '') {
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new ApiError('VALIDATION_ERROR', 'Body must be valid JSON');
    }
  }
  const r = adminTournamentPublishBodySchema.safeParse(parsed);
  if (!r.success) throw new ApiError('VALIDATION_ERROR', 'Body must be empty or {}');
  return json(await publishTournament(ctx.deps, admin.id, ctx.params.id!));
});
