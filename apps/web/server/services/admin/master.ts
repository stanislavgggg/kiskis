import { lockTournament } from '@kiskis/engine';
import {
  ApiError,
  PRIZE_ASSET,
  adminRoundDeleteResponseSchema,
  adminTournamentProgressResponseSchema,
  computeAttentionReasons,
  computeCanFinish,
  computeHoldReason,
  computeReadiness,
  computeRoundBlockers,
  computeRoundPhase,
  computeTournamentBlockers,
  isInPlayInRound,
  publicName,
  roundBlockersApply,
  tournamentReadinessResponseSchema,
  type AdminTournamentProgressResponse,
} from '@kiskis/shared';
import { iso, type ServiceDeps, type Tx } from '../common';
import { queueLive } from '../../live/collect';
import { notFound, roundDto, tournamentDto, writeAudit } from './common';

// Мастер турнира и прогресс раундов (API_CONTRACT §6, SPEC §11.4–11.5). Правила — чистые функции в
// `packages/shared` (`liveRules`), здесь — загрузка данных, транзакции и аудит.

async function loadForReadiness(db: ServiceDeps['db'] | Tx, id: string) {
  const t = await db.tournament.findUnique({
    where: { id },
    include: {
      rounds: {
        orderBy: { index: 'asc' },
        include: { matches: { select: { id: true, sport: true, status: true, startsAt: true } } },
      },
    },
  });
  if (!t) throw notFound('Tournament');
  return t;
}

function readinessOf(t: Awaited<ReturnType<typeof loadForReadiness>>, now: Date) {
  return computeReadiness(
    {
      sport: t.sport,
      prizePool: t.prizePool,
      endAt: t.endAt,
      rounds: t.rounds.map((r) => ({
        id: r.id,
        index: r.index,
        lockAt: r.lockAt,
        needsAdminDecision: r.needsAdminDecision,
        matches: r.matches,
      })),
    },
    now,
  );
}

/** `GET .../readiness`: для не-`DRAFT` те же списки, `ready = false`. */
export async function getReadiness(deps: ServiceDeps, tournamentId: string) {
  const t = await loadForReadiness(deps.db, tournamentId);
  const { blockers, warnings } = readinessOf(t, deps.clock.now());
  return tournamentReadinessResponseSchema.parse({
    tournamentId: t.id,
    status: t.status,
    ready: t.status === 'DRAFT' && blockers.length === 0,
    blockers,
    warnings,
  });
}

/** Блокировка строк турнира и всех его раундов (`SELECT … FOR UPDATE`): гонка с правкой раунда невозможна. */
async function lockTournamentAndRounds(tx: Tx, tournamentId: string): Promise<void> {
  await lockTournament(tx, tournamentId);
  await tx.$queryRaw`SELECT id FROM "Round" WHERE "tournamentId" = ${tournamentId} FOR UPDATE`;
}

/** `POST .../publish`: `DRAFT → OPEN` с проверкой готовности в той же транзакции. */
export async function publishTournament(deps: ServiceDeps, actorId: string, tournamentId: string) {
  const res = await deps.db.$transaction(async (tx) => {
    await lockTournamentAndRounds(tx, tournamentId);
    const t = await loadForReadiness(tx, tournamentId);
    if (t.status !== 'DRAFT')
      throw new ApiError(
        'INVALID_STATUS_TRANSITION',
        `Cannot publish a tournament in status ${t.status}`,
      );
    const { blockers, warnings } = readinessOf(t, deps.clock.now());
    if (blockers.length > 0)
      throw new ApiError('TOURNAMENT_NOT_READY', 'Tournament is not ready to publish', {
        blockers,
      });
    const updated = await tx.tournament.update({
      where: { id: tournamentId },
      data: { status: 'OPEN' },
    });
    await writeAudit(tx, deps.clock, {
      actorId,
      action: 'TOURNAMENT_STATUS',
      entityType: 'Tournament',
      entityId: tournamentId,
      meta: { from: 'DRAFT', to: 'OPEN', via: 'publish' },
    });
    return { ...tournamentDto(updated), warnings };
  });
  queueLive({ tournamentId, kind: 'tournament' });
  return res;
}

/** `DELETE /api/admin/rounds/:roundId` — только в `DRAFT`; следующие раунды сдвигаются на −1 по одному (index ↑). */
export async function deleteRound(deps: ServiceDeps, actorId: string, roundId: string) {
  return deps.db.$transaction(async (tx) => {
    const head = await tx.round.findUnique({
      where: { id: roundId },
      select: { tournamentId: true },
    });
    if (!head) throw notFound('Round');
    const tournamentId = head.tournamentId;
    await lockTournamentAndRounds(tx, tournamentId);
    const r = await tx.round.findUnique({
      where: { id: roundId },
      include: {
        tournament: { select: { status: true } },
        matches: { select: { id: true }, orderBy: [{ startsAt: 'asc' }, { id: 'asc' }] },
      },
    });
    if (!r) throw notFound('Round'); // удалён параллельно до получения блокировки
    if (r.tournament.status !== 'DRAFT')
      throw new ApiError('ROUND_NOT_EDITABLE', 'Rounds can only be deleted in a DRAFT tournament');

    const matchIds = r.matches.map((m) => m.id);
    await tx.match.updateMany({ where: { roundId }, data: { roundId: null } });
    await tx.round.delete({ where: { id: roundId } });
    // Уникальность (tournamentId, index) не deferrable: сдвигаем по одному, в порядке index ↑.
    const higher = await tx.round.findMany({
      where: { tournamentId, index: { gt: r.index } },
      orderBy: { index: 'asc' },
      select: { id: true, index: true },
    });
    const reindexed: { roundId: string; from: number; to: number }[] = [];
    for (const h of higher) {
      await tx.round.update({ where: { id: h.id }, data: { index: h.index - 1 } });
      reindexed.push({ roundId: h.id, from: h.index, to: h.index - 1 });
    }
    await writeAudit(tx, deps.clock, {
      actorId,
      action: 'ROUND_DELETE',
      entityType: 'Round',
      entityId: roundId,
      meta: { index: r.index, lockAt: iso(r.lockAt), matchIds, reindexed },
    });
    const rest = await tx.round.findMany({
      where: { tournamentId },
      orderBy: { index: 'asc' },
      include: { matches: { select: { id: true }, orderBy: [{ startsAt: 'asc' }, { id: 'asc' }] } },
    });
    return adminRoundDeleteResponseSchema.parse({ rounds: rest.map((x) => roundDto(x)) });
  });
}

// ---------- Прогресс ----------
type Pick = 'HOME' | 'DRAW' | 'AWAY';
type MatchStatus = 'SCHEDULED' | 'LIVE' | 'FINISHED' | 'CANCELLED';

export interface ProgressSrcMatch {
  id: string;
  sport: 'FOOTBALL' | 'BASKETBALL';
  league: string;
  home: string;
  away: string;
  homeLogoUrl: string | null;
  awayLogoUrl: string | null;
  startsAt: Date;
  originalStartsAt: Date | null;
  status: MatchStatus;
  winner: Pick | null;
  homeScore: number | null;
  awayScore: number | null;
  source: 'API' | 'MANUAL';
  overriddenAt: Date | null;
  providerSyncedAt: Date | null;
  providerStatus:
    | 'SCHEDULED'
    | 'LIVE'
    | 'FINISHED'
    | 'POSTPONED'
    | 'SUSPENDED'
    | 'ABANDONED'
    | 'CANCELLED'
    | 'AWARDED'
    | null;
  providerWinner: Pick | null;
  providerHomeScore: number | null;
  providerAwayScore: number | null;
}

export interface ProgressSource {
  now: Date;
  tournament: {
    id: string;
    slug: string;
    name: string;
    sport: 'FOOTBALL' | 'BASKETBALL';
    status: 'DRAFT' | 'OPEN' | 'RUNNING' | 'FINISHED';
    prizePool: string;
    prizePerWinner: string | null;
    startAt: Date;
    endAt: Date;
  };
  rounds: {
    id: string;
    index: number;
    status: 'PENDING' | 'LOCKED' | 'SETTLED';
    lockAt: Date;
    postponedAt: Date | null;
    needsAdminDecision: boolean;
    matches: ProgressSrcMatch[];
  }[];
  entries: {
    id: string;
    status: 'ALIVE' | 'ELIMINATED' | 'WINNER';
    eliminatedInRound: number | null;
    eliminationReason: 'ROUND' | 'BAN' | null;
  }[];
  /** Прогнозы участий турнира на матчи его раундов: `matchId → entryId → pick`. */
  picks: Map<string, Map<string, Pick>>;
  settlement: {
    winners: { publicName: string; walletSet: boolean; payoutStatus: 'PENDING' | 'PAID' | null }[];
    payoutsPending: number;
    payoutsPaid: number;
  } | null;
}

/** Чистая сборка тела `GET .../progress`. */
export function assembleProgress(src: ProgressSource): AdminTournamentProgressResponse {
  const { now, tournament: t } = src;
  const rounds = [...src.rounds].sort((a, b) => a.index - b.index);
  const aliveCount = src.entries.filter((e) => e.status === 'ALIVE').length;
  const byStart = (a: ProgressSrcMatch, b: ProgressSrcMatch) =>
    a.startsAt.getTime() - b.startsAt.getTime() || a.id.localeCompare(b.id);

  const outRounds = rounds.map((r) => {
    const matches = [...r.matches].sort(byStart);
    const phase = computeRoundPhase(
      {
        status: r.status,
        lockAt: r.lockAt,
        needsAdminDecision: r.needsAdminDecision,
        tournamentStatus: t.status,
      },
      now,
    );
    const inPlay = src.entries.filter((e) => isInPlayInRound(e, r.index));
    const active = matches.filter((m) => m.status !== 'CANCELLED');
    const picksComplete = inPlay.filter((e) =>
      active.every((m) => src.picks.get(m.id)?.has(e.id)),
    ).length;
    const settled = r.status === 'SETTLED';
    const eliminated = settled
      ? src.entries.filter(
          (e) =>
            e.status === 'ELIMINATED' &&
            e.eliminatedInRound === r.index &&
            e.eliminationReason === 'ROUND',
        ).length
      : null;
    const banned = settled
      ? src.entries.filter(
          (e) =>
            e.status === 'ELIMINATED' &&
            e.eliminatedInRound === r.index &&
            e.eliminationReason === 'BAN',
        ).length
      : null;
    const ctx = {
      round: { status: r.status, needsAdminDecision: r.needsAdminDecision },
      tournamentStatus: t.status,
    };
    return {
      id: r.id,
      index: r.index,
      status: r.status,
      phase,
      holdReason:
        phase === 'ON_HOLD'
          ? computeHoldReason(
              true,
              matches.map((m) => m.status),
            )
          : null,
      lockAt: iso(r.lockAt),
      postponedAt: r.postponedAt ? iso(r.postponedAt) : null,
      needsAdminDecision: r.needsAdminDecision,
      matches: matches.map((m) => {
        const dist = { total: 0, HOME: 0, DRAW: 0, AWAY: 0 };
        for (const p of src.picks.get(m.id)?.values() ?? []) {
          dist.total++;
          dist[p]++;
        }
        return {
          id: m.id,
          sport: m.sport,
          league: m.league,
          home: m.home,
          away: m.away,
          homeLogoUrl: m.homeLogoUrl,
          awayLogoUrl: m.awayLogoUrl,
          startsAt: iso(m.startsAt),
          originalStartsAt: m.originalStartsAt ? iso(m.originalStartsAt) : null,
          status: m.status,
          winner: m.winner,
          homeScore: m.homeScore,
          awayScore: m.awayScore,
          source: m.source,
          overriddenAt: m.overriddenAt ? iso(m.overriddenAt) : null,
          providerSyncedAt: m.providerSyncedAt ? iso(m.providerSyncedAt) : null,
          attentionReasons: computeAttentionReasons(m, ctx, now),
          predictions: dist,
        };
      }),
      counts: {
        inPlay: inPlay.length,
        picksComplete,
        picksMissing: inPlay.length - picksComplete,
        survived: eliminated === null ? null : inPlay.length - eliminated - (banned ?? 0),
        eliminated,
        banned,
      },
      blockers: roundBlockersApply(t.status)
        ? computeRoundBlockers({ ...r, matches }, t.status, now)
        : [],
    };
  });

  let currentRoundId: string | null = null;
  for (const r of rounds)
    if (r.status !== 'SETTLED') {
      currentRoundId = r.id;
      break;
    }

  return adminTournamentProgressResponseSchema.parse({
    serverNow: iso(now),
    tournament: {
      id: t.id,
      slug: t.slug,
      name: t.name,
      sport: t.sport,
      status: t.status,
      prizePool: t.prizePool,
      prizePerWinner: t.prizePerWinner,
      asset: PRIZE_ASSET,
      startAt: iso(t.startAt),
      endAt: iso(t.endAt),
      aliveCount,
      totalCount: src.entries.length,
      currentRoundId,
      canFinish: computeCanFinish(t.status, rounds),
    },
    blockers: computeTournamentBlockers({ status: t.status, aliveCount, rounds }),
    rounds: outRounds,
    settlement:
      t.status === 'FINISHED' && src.settlement
        ? {
            winners: src.settlement.winners,
            prizePerWinner: t.prizePerWinner,
            asset: PRIZE_ASSET,
            payoutsPending: src.settlement.payoutsPending,
            payoutsPaid: src.settlement.payoutsPaid,
            winnersWithoutWallet: src.settlement.winners.filter((w) => !w.walletSet).length,
          }
        : null,
  });
}

/** `GET .../progress` — только чтение, любой статус турнира. */
export async function getTournamentProgress(
  deps: ServiceDeps,
  tournamentId: string,
): Promise<AdminTournamentProgressResponse> {
  const t = await deps.db.tournament.findUnique({
    where: { id: tournamentId },
    include: {
      rounds: {
        orderBy: { index: 'asc' },
        include: { matches: { include: { competition: { select: { name: true } } } } },
      },
    },
  });
  if (!t) throw notFound('Tournament');
  const now = deps.clock.now();
  const [entries, preds, payouts] = await Promise.all([
    deps.db.entry.findMany({
      where: { tournamentId },
      select: {
        id: true,
        status: true,
        eliminatedInRound: true,
        eliminationReason: true,
        user: { select: { id: true, displayName: true, walletAddress: true } },
      },
    }),
    deps.db.prediction.findMany({
      where: { entry: { tournamentId }, match: { round: { tournamentId } } },
      select: { entryId: true, matchId: true, pick: true },
    }),
    t.status === 'FINISHED'
      ? deps.db.payout.findMany({ where: { tournamentId }, select: { userId: true, status: true } })
      : Promise.resolve([]),
  ]);
  const picks = new Map<string, Map<string, Pick>>();
  for (const p of preds) {
    const m = picks.get(p.matchId) ?? new Map<string, Pick>();
    m.set(p.entryId, p.pick);
    picks.set(p.matchId, m);
  }
  const payoutByUser = new Map(payouts.map((p) => [p.userId, p.status]));
  const winners = entries
    .filter((e) => e.status === 'WINNER')
    .map((e) => ({
      publicName: publicName(e.user),
      walletSet: Boolean(e.user.walletAddress),
      payoutStatus: payoutByUser.get(e.user.id) ?? null,
    }))
    .sort((a, b) => (a.publicName < b.publicName ? -1 : a.publicName > b.publicName ? 1 : 0));

  return assembleProgress({
    now,
    tournament: {
      id: t.id,
      slug: t.slug,
      name: t.name,
      sport: t.sport,
      status: t.status,
      prizePool: t.prizePool.toFixed(2),
      prizePerWinner: t.prizePerWinner ? t.prizePerWinner.toFixed(2) : null,
      startAt: t.startAt,
      endAt: t.endAt,
    },
    rounds: t.rounds.map((r) => ({
      id: r.id,
      index: r.index,
      status: r.status,
      lockAt: r.lockAt,
      postponedAt: r.postponedAt,
      needsAdminDecision: r.needsAdminDecision,
      matches: r.matches.map((m) => ({
        id: m.id,
        sport: m.sport,
        league: m.competition?.name ?? m.league,
        home: m.home,
        away: m.away,
        homeLogoUrl: m.homeLogoUrl,
        awayLogoUrl: m.awayLogoUrl,
        startsAt: m.startsAt,
        originalStartsAt: m.originalStartsAt,
        status: m.status,
        winner: m.winner,
        homeScore: m.homeScore,
        awayScore: m.awayScore,
        source: m.source,
        overriddenAt: m.overriddenAt,
        providerSyncedAt: m.providerSyncedAt,
        providerStatus: m.providerStatus,
        providerWinner: m.providerWinner,
        providerHomeScore: m.providerHomeScore,
        providerAwayScore: m.providerAwayScore,
      })),
    })),
    entries,
    picks,
    settlement:
      t.status === 'FINISHED'
        ? {
            winners,
            payoutsPending: payouts.filter((p) => p.status === 'PENDING').length,
            payoutsPaid: payouts.filter((p) => p.status === 'PAID').length,
          }
        : null,
  });
}
