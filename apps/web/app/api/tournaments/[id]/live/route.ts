import { api } from '@/server/http';
import { getTournamentGrid, findVisibleTournament } from '@/server/live/grid';
import { acquireStreamSlot, createLiveStream, sseResponse } from '@/server/live/stream';
import { clientIp } from '@/server/session';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** Поток SSE турнира (API_CONTRACT §2.1). Сессия читается один раз при открытии; сверх лимита — 429 JSON. */
export const GET = api(async (ctx) => {
  const { deps, req } = ctx;
  const userId = await deps.getSessionUserId(req);
  const t = await findVisibleTournament(deps, ctx.params.id!); // 404 JSON до открытия потока
  if (!deps.liveBus) throw new Error('liveBus is not configured');
  const release = acquireStreamSlot(clientIp(req));
  return sseResponse(
    createLiveStream({
      clock: deps.clock,
      bus: deps.liveBus,
      tournamentId: t.id,
      loadGrid: () => getTournamentGrid(deps, t.id, userId),
      release,
      signal: req.signal,
    }),
  );
});
