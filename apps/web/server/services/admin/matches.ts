import type { Prisma } from '@kiskis/db';
import {
  importFixtures,
  lockTournament,
  resettleRoundTx,
  settleRoundTx,
  type SettleResult,
} from '@kiskis/engine';
import {
  ApiError,
  type Pick,
  type adminMatchCreateSchema,
  type adminMatchImportSchema,
  type adminMatchOverrideSchema,
  type adminMatchPatchSchema,
  type adminMatchesQuerySchema,
} from '@kiskis/shared';
import type { z } from 'zod';
import type { Deps } from '../../deps';
import type { ServiceDeps, Tx } from '../common';
import { queueLiveMatches, queueLiveRound } from '../../live/collect';
import { diffFields, matchDto, notFound, paginate, writeAudit } from './common';

type ListQuery = z.infer<typeof adminMatchesQuerySchema>;
type CreateBody = z.infer<typeof adminMatchCreateSchema>;
type PatchBody = z.infer<typeof adminMatchPatchSchema>;
type ImportBody = z.infer<typeof adminMatchImportSchema>;
type OverrideBody = z.infer<typeof adminMatchOverrideSchema>;

export async function listMatches(deps: ServiceDeps, q: ListQuery) {
  const where: Prisma.MatchWhereInput = {};
  if (q.date) {
    const from = new Date(`${q.date}T00:00:00.000Z`);
    if (Number.isNaN(from.getTime())) throw new ApiError('VALIDATION_ERROR', 'Invalid date');
    where.startsAt = { gte: from, lt: new Date(from.getTime() + 86_400_000) };
  }
  if (q.sport) where.sport = q.sport;
  if (q.league) where.league = { contains: q.league, mode: 'insensitive' };
  if (q.source) where.source = q.source;
  if (q.status) where.status = q.status;
  if (q.roundId) where.roundId = q.roundId;
  if (q.unassigned === 'true') where.roundId = null;
  const page = await paginate(q, (args) =>
    deps.db.match.findMany({
      ...args,
      where,
      orderBy: [{ startsAt: 'desc' }, { id: 'desc' }],
    }),
  );
  return { items: page.items.map(matchDto), nextCursor: page.nextCursor };
}

export async function createMatch(deps: ServiceDeps, actorId: string, body: CreateBody) {
  return deps.db.$transaction(async (tx) => {
    const m = await tx.match.create({
      data: {
        source: 'MANUAL',
        sport: body.sport,
        league: body.league,
        home: body.home,
        away: body.away,
        startsAt: new Date(body.startsAt),
        homeLogoUrl: body.homeLogoUrl ?? null,
        awayLogoUrl: body.awayLogoUrl ?? null,
      },
    });
    await writeAudit(tx, deps.clock, {
      actorId,
      action: 'MATCH_CREATE',
      entityType: 'Match',
      entityId: m.id,
      meta: { homeLogoUrl: m.homeLogoUrl, awayLogoUrl: m.awayLogoUrl },
    });
    return matchDto(m);
  });
}

/**
 * Импорт из `SportsProvider`. Каждая фикстура применяется своей транзакцией (идемпотентно по
 * `provider + externalId`), поэтому одна запись аудита пишется после импорта; повтор без изменений записи не даёт.
 */
export async function importMatches(deps: Deps, actorId: string, body: ImportBody) {
  const from = new Date(body.from);
  const to = new Date(body.to);
  if (to < from) throw new ApiError('VALIDATION_ERROR', 'to must not be before from');
  const provider = deps.getProvider();
  if (!provider) throw new ApiError('NOT_FOUND', 'Sports provider is not configured');
  const res = await importFixtures(deps.db, provider, {
    sport: body.sport,
    league: body.league,
    from,
    to,
  });
  if (res.updated > 0) queueLiveMatches(res.matchIds);
  if ((res.created > 0 || res.updated > 0) && res.matchIds.length > 0) {
    await deps.db.$transaction((tx) =>
      writeAudit(tx, deps.clock, {
        actorId,
        action: 'MATCH_IMPORT',
        entityType: 'Match',
        entityId: res.matchIds[0]!,
        meta: { matchIds: res.matchIds, created: res.created, updated: res.updated },
      }),
    );
  }
  return res;
}

export async function patchMatch(deps: ServiceDeps, actorId: string, id: string, body: PatchBody) {
  return deps.db.$transaction(async (tx) => {
    const head = await tx.match.findUnique({
      where: { id },
      select: { round: { select: { tournamentId: true } } },
    });
    if (!head) throw notFound('Match');
    if (head.round) await lockTournament(tx, head.round.tournamentId);
    const m = await tx.match.findUniqueOrThrow({
      where: { id },
      include: { round: { include: { tournament: { select: { sport: true } } } } },
    });

    const startsAt = body.startsAt ? new Date(body.startsAt) : undefined;
    const next = {
      sport: body.sport,
      league: body.league,
      home: body.home,
      away: body.away,
      startsAt,
      homeLogoUrl: body.homeLogoUrl,
      awayLogoUrl: body.awayLogoUrl,
    };
    const changes = diffFields(
      {
        sport: m.sport,
        league: m.league,
        home: m.home,
        away: m.away,
        startsAt: m.startsAt,
        homeLogoUrl: m.homeLogoUrl,
        awayLogoUrl: m.awayLogoUrl,
      },
      next,
    );
    if (Object.keys(changes).length === 0) return matchDto(m); // идемпотентный повтор

    if (m.round && (changes.sport || changes.startsAt)) {
      if (m.round.status !== 'PENDING')
        throw new ApiError('ROUND_NOT_EDITABLE', 'Round is not PENDING');
      if (body.sport && body.sport !== m.round.tournament.sport)
        throw new ApiError('SPORT_MISMATCH', 'Match sport differs from tournament sport');
      if (startsAt && startsAt < m.round.lockAt)
        throw new ApiError('LOCK_AFTER_KICKOFF', 'Match starts before the round lockAt');
    }

    const updated = await tx.match.update({
      where: { id },
      data: Object.fromEntries(
        Object.keys(changes).map((k) => [
          k,
          k === 'startsAt' ? startsAt : next[k as keyof typeof next],
        ]),
      ),
    });
    const logos: Record<string, string | null> = {};
    if (changes.homeLogoUrl) logos.homeLogoUrl = updated.homeLogoUrl;
    if (changes.awayLogoUrl) logos.awayLogoUrl = updated.awayLogoUrl;
    await writeAudit(tx, deps.clock, {
      actorId,
      action: 'MATCH_UPDATE',
      entityType: 'Match',
      entityId: id,
      meta: { changes, ...logos },
    });
    if (m.round) queueLiveMatches([id]);
    return matchDto(updated);
  });
}

interface ActionOpts {
  /** `"simulator"` — действие пришло из staging-симулятора (API_CONTRACT §7). */
  via?: 'simulator';
}

/** Пересчёт раунда после изменения матча: SETTLED → пересчёт с нуля, LOCKED → расчёт, иначе ничего. */
async function recalcRound(
  tx: Tx,
  round: { id: string; status: string } | null,
): Promise<{ meta: Record<string, unknown> }> {
  if (!round) return { meta: {} };
  const changed = (r: SettleResult) => [...r.eliminatedEntryIds, ...r.revivedEntryIds];
  if (round.status === 'SETTLED') {
    const r = await resettleRoundTx(tx, round.id);
    return { meta: { resettledRoundId: round.id, changedEntryIds: changed(r) } };
  }
  if (round.status === 'LOCKED') {
    const r = await settleRoundTx(tx, round.id);
    return r.outcome === 'SETTLED'
      ? { meta: { settledRoundId: round.id, changedEntryIds: changed(r) } }
      : { meta: {} };
  }
  return { meta: {} };
}

async function loadMatchForUpdate(tx: Tx, id: string) {
  const head = await tx.match.findUnique({
    where: { id },
    select: { round: { select: { tournamentId: true } } },
  });
  if (!head) throw notFound('Match');
  if (head.round) await lockTournament(tx, head.round.tournamentId);
  return tx.match.findUniqueOrThrow({
    where: { id },
    include: { round: { select: { id: true, status: true } } },
  });
}

/**
 * Отмена матча (SPEC §9 п.4). Идемпотентно: повтор — 200 без записи аудита.
 * Матч SETTLED-раунда — пересчёт раунда движком (или 409 `ROUND_RESETTLE_FORBIDDEN`).
 */
export async function cancelMatch(
  deps: ServiceDeps,
  actorId: string,
  id: string,
  opts: ActionOpts = {},
) {
  return deps.db.$transaction(
    async (tx) => {
      const m = await loadMatchForUpdate(tx, id);
      if (m.status === 'CANCELLED') return matchDto(m);

      const now = deps.clock.now();
      const updated = await tx.match.update({
        where: { id },
        data: {
          status: 'CANCELLED',
          winner: null,
          overriddenBy: actorId,
          overriddenAt: now,
        },
      });
      const { meta } = await recalcRound(tx, m.round);
      if (m.round && m.round.status !== 'SETTLED') {
        const active = await tx.match.count({
          where: { roundId: m.round.id, status: { not: 'CANCELLED' } },
        });
        if (active === 0)
          await tx.round.update({ where: { id: m.round.id }, data: { needsAdminDecision: true } });
      }
      await writeAudit(tx, deps.clock, {
        actorId,
        action: 'MATCH_CANCEL',
        entityType: 'Match',
        entityId: id,
        meta: { ...(opts.via ? { via: opts.via } : {}), ...meta },
      });
      // Отмена меняет состояние раунда (пауза, пересчёт) → снимок.
      if (m.round) queueLiveRound(m.round.id);
      return matchDto(updated);
    },
    { timeout: 30_000 },
  );
}

function resultWinner(home: number, away: number): Pick {
  return home > away ? 'HOME' : home < away ? 'AWAY' : 'DRAW';
}

/** Ручной результат / повторная активация (SPEC §4). Пересчёт затронутого раунда — один раз, в той же транзакции. */
export async function overrideMatch(
  deps: ServiceDeps,
  actorId: string,
  id: string,
  body: OverrideBody,
  opts: ActionOpts = {},
) {
  if (body.status === undefined && body.homeScore === undefined && body.awayScore === undefined)
    throw new ApiError('VALIDATION_ERROR', 'Nothing to override');
  return deps.db.$transaction(
    async (tx) => {
      const m = await loadMatchForUpdate(tx, id);

      const status = body.status ?? m.status;
      const finished = status === 'FINISHED';
      const winner: Pick | null = finished ? (body.winner ?? m.winner) : null;
      if (finished && winner === null)
        throw new ApiError('VALIDATION_ERROR', 'FINISHED requires winner');
      if (winner === 'DRAW' && m.sport === 'BASKETBALL')
        throw new ApiError('VALIDATION_ERROR', 'DRAW is not allowed in BASKETBALL');
      // Если статус не меняется на FINISHED, счёт берём из тела, иначе остаётся прежним; смена статуса сбрасывает результат.
      const keepScores = body.status === undefined || body.status === m.status;
      let homeScore = body.homeScore ?? (keepScores ? m.homeScore : null);
      let awayScore = body.awayScore ?? (keepScores ? m.awayScore : null);
      if (finished && winner && homeScore !== null && awayScore !== null) {
        if (resultWinner(homeScore, awayScore) !== winner) {
          // Явно переданный счёт, противоречащий winner, — ошибка (Zod ловит пару в теле); устаревший счёт сбрасываем.
          if (body.homeScore !== undefined && body.awayScore !== undefined)
            throw new ApiError('VALIDATION_ERROR', 'Score does not match winner');
          homeScore = null;
          awayScore = null;
        }
      }

      const unchanged =
        m.overriddenAt !== null &&
        m.status === status &&
        m.winner === winner &&
        m.homeScore === homeScore &&
        m.awayScore === awayScore;
      if (unchanged) return matchDto(m);

      if (m.round?.status === 'SETTLED' && body.status !== 'FINISHED')
        throw new ApiError(
          'ROUND_RESETTLE_FORBIDDEN',
          'Only FINISHED override is allowed in a settled round',
        );

      const before = {
        status: m.status,
        winner: m.winner,
        homeScore: m.homeScore,
        awayScore: m.awayScore,
      };
      const updated = await tx.match.update({
        where: { id },
        data: {
          status,
          winner,
          homeScore,
          awayScore,
          overriddenBy: actorId,
          overriddenAt: deps.clock.now(),
        },
      });
      const { meta } = await recalcRound(tx, m.round);
      await writeAudit(tx, deps.clock, {
        actorId,
        action: 'MATCH_OVERRIDE',
        entityType: 'Match',
        entityId: id,
        meta: {
          ...(opts.via ? { via: opts.via } : {}),
          before,
          after: { status, winner, homeScore, awayScore },
          ...meta,
        },
      });
      // Расчёт/пересчёт раунда меняет исходы и счётчики → снимок; в PENDING-раунде меняется только матч.
      if (m.round) {
        if (m.round.status === 'PENDING') queueLiveMatches([id]);
        else queueLiveRound(m.round.id);
      }
      return matchDto(updated);
    },
    { timeout: 30_000 },
  );
}
