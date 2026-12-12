import type { Prisma } from '@kiskis/db';
import {
  PRIZE_ASSET,
  PUBLIC_CACHE_TTL_SECONDS,
  PUBLIC_LEADERBOARD_TOP_SIZE,
  type PublicHomeMatch,
  type PublicLeaderboardTopResponse,
  type PublicNextDeadlineResponse,
  type PublicResultsResponse,
  type PublicRunningTournamentsQuery,
  type PublicRunningTournamentsResponse,
  type PublicStatsResponse,
  type PublicUpcomingQuery,
  type PublicResultsQuery,
  type PublicUpcomingResponse,
} from '@kiskis/shared';
import { cached } from '../public-cache';
import { iso, money, type ServiceDeps } from './common';
import { getLeaderboard } from './leaderboard';

/**
 * Публичные данные главной v2 (API_CONTRACT §4.1, GGG-148). Без сессии и без PII:
 * наружу не уходят User.id/Entry.id, provider*, overridden*, email и т.п.
 */

const ACTIVE = ['OPEN', 'RUNNING'] as const;

const matchInclude = {
  competition: true,
  round: { include: { tournament: { select: { id: true, slug: true, name: true } } } },
} satisfies Prisma.MatchInclude;

type MatchRow = Prisma.MatchGetPayload<{ include: typeof matchInclude }>;

/** Строка матча → publicHomeMatch. Матч без раунда сюда не попадает (фильтры запросов). */
function toPublicMatch(m: MatchRow): PublicHomeMatch {
  const round = m.round!;
  const status = m.status as 'SCHEDULED' | 'LIVE' | 'FINISHED';
  const scored = status !== 'SCHEDULED';
  return {
    id: m.id,
    sport: m.sport,
    status,
    startsAt: iso(m.startsAt),
    league: m.competition?.name ?? m.league,
    competition: m.competition
      ? {
          id: m.competition.id,
          name: m.competition.name,
          type: m.competition.type,
          country: m.competition.country,
          logoUrl: m.competition.logoUrl,
        }
      : null,
    stage: m.stage,
    venue: m.venue,
    home: m.home,
    away: m.away,
    homeLogoUrl: m.homeLogoUrl,
    awayLogoUrl: m.awayLogoUrl,
    homeScore: scored ? m.homeScore : null,
    awayScore: scored ? m.awayScore : null,
    winner: status === 'FINISHED' ? m.winner : null,
    tournament: round.tournament,
    round: { id: round.id, index: round.index, lockAt: iso(round.lockAt) },
  };
}

// ---------- upcoming ----------
export function getUpcoming(
  deps: ServiceDeps,
  q: PublicUpcomingQuery,
): Promise<PublicUpcomingResponse> {
  return cached(
    deps.clock,
    `upcoming:${q.limit}`,
    PUBLIC_CACHE_TTL_SECONDS.matchesUpcoming,
    async () => {
      const now = deps.clock.now();
      const base = {
        round: { tournament: { status: { in: [...ACTIVE] } } },
      } satisfies Prisma.MatchWhereInput;
      const order = [{ startsAt: 'asc' }, { id: 'asc' }] as const;
      const live = await deps.db.match.findMany({
        where: { ...base, status: 'LIVE' },
        include: matchInclude,
        orderBy: [...order],
        take: q.limit,
      });
      const rest = q.limit - live.length;
      const scheduled =
        rest > 0
          ? await deps.db.match.findMany({
              where: { ...base, status: 'SCHEDULED', startsAt: { gte: now } },
              include: matchInclude,
              orderBy: [...order],
              take: rest,
            })
          : [];
      return { items: [...live, ...scheduled].map(toPublicMatch) };
    },
  );
}

// ---------- results ----------
export function getResults(
  deps: ServiceDeps,
  q: PublicResultsQuery,
): Promise<PublicResultsResponse> {
  return cached(
    deps.clock,
    `results:${q.limit}`,
    PUBLIC_CACHE_TTL_SECONDS.matchesResults,
    async () => {
      const rows = await deps.db.match.findMany({
        where: {
          status: 'FINISHED',
          round: {
            status: { in: ['LOCKED', 'SETTLED'] },
            tournament: { status: { in: ['OPEN', 'RUNNING', 'FINISHED'] } },
          },
        },
        include: matchInclude,
        orderBy: [{ startsAt: 'desc' }, { id: 'desc' }],
        take: q.limit,
      });
      if (rows.length === 0) return { items: [] };

      // Прогнозы на эти матчи от участий турнира их раунда (учитываемые).
      const preds = await deps.db.prediction.findMany({
        where: {
          matchId: { in: rows.map((m) => m.id) },
          OR: rows.map((m) => ({ matchId: m.id, entry: { tournamentId: m.round!.tournamentId } })),
        },
        select: { matchId: true, entryId: true, pick: true },
      });
      const byMatch = new Map<string, Map<string, string>>();
      for (const p of preds) {
        const mm = byMatch.get(p.matchId) ?? new Map<string, string>();
        mm.set(p.entryId, p.pick);
        byMatch.set(p.matchId, mm);
      }

      // Выбывшие по ROUND в рассчитанных раундах: пары (турнир, индекс раунда).
      const settled = rows.filter((m) => m.round!.status === 'SETTLED');
      const eliminated =
        settled.length > 0
          ? await deps.db.entry.findMany({
              where: {
                status: 'ELIMINATED',
                eliminationReason: 'ROUND',
                OR: settled.map((m) => ({
                  tournamentId: m.round!.tournamentId,
                  eliminatedInRound: m.round!.index,
                })),
              },
              select: { id: true, tournamentId: true, eliminatedInRound: true },
            })
          : [];

      return {
        items: rows.map((m) => {
          const r = m.round!;
          const picks = byMatch.get(m.id) ?? new Map<string, string>();
          let eliminatedCount: number | null = null;
          if (r.status === 'SETTLED') {
            eliminatedCount = eliminated.filter(
              (e) =>
                e.tournamentId === r.tournamentId &&
                e.eliminatedInRound === r.index &&
                picks.get(e.id) !== m.winner,
            ).length;
            // winner = null (нет исхода) → «нет прогноза или pick ≠ winner» всегда верно; picks.get = undefined === null — false, ок.
          }
          return {
            ...toPublicMatch(m),
            status: 'FINISHED' as const,
            playersCount: picks.size,
            eliminatedCount,
          };
        }),
      };
    },
  );
}

// ---------- next deadline ----------
async function computeNextDeadline(deps: ServiceDeps): Promise<PublicNextDeadlineResponse> {
  const now = deps.clock.now();
  const round = await deps.db.round.findFirst({
    where: { status: 'PENDING', lockAt: { gt: now }, tournament: { status: { in: [...ACTIVE] } } },
    orderBy: [{ lockAt: 'asc' }, { id: 'asc' }],
    include: {
      tournament: true,
      matches: {
        where: { status: { not: 'CANCELLED' } },
        include: matchInclude,
        orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
      },
    },
  });
  if (!round) return { item: null };
  const t = round.tournament;
  const [alive, total] = await Promise.all([
    deps.db.entry.count({ where: { tournamentId: t.id, status: 'ALIVE' } }),
    deps.db.entry.count({ where: { tournamentId: t.id } }),
  ]);
  return {
    item: {
      tournament: {
        id: t.id,
        slug: t.slug,
        name: t.name,
        sport: t.sport,
        status: t.status as 'OPEN' | 'RUNNING',
        prizePool: money(t.prizePool),
        asset: PRIZE_ASSET,
        aliveCount: alive,
        totalCount: total,
      },
      round: {
        id: round.id,
        index: round.index,
        lockAt: iso(round.lockAt),
        postponedAt: round.postponedAt ? iso(round.postponedAt) : null,
      },
      // Матчи раунда: LIVE/SCHEDULED/FINISHED (CANCELLED отфильтрован).
      matches: round.matches.slice(0, 5).map(toPublicMatch),
    },
  };
}

export function getNextDeadline(deps: ServiceDeps): Promise<PublicNextDeadlineResponse> {
  return cached(
    deps.clock,
    'next-deadline',
    PUBLIC_CACHE_TTL_SECONDS.nextDeadline,
    () => computeNextDeadline(deps),
    // Закрытый раунд из кеша не отдаём (§4.1).
    (v, now) => v.item === null || new Date(v.item.round.lockAt).getTime() > now.getTime(),
  );
}

// ---------- featured tournament ----------
/** Витринный турнир (§4.1): next-deadline → RUNNING с max aliveCount → последний FINISHED → null. */
async function featuredTournamentId(deps: ServiceDeps): Promise<string | null> {
  const nd = await computeNextDeadline(deps);
  if (nd.item) return nd.item.tournament.id;

  const running = await deps.db.tournament.findMany({
    where: { status: 'RUNNING' },
    select: { id: true, startAt: true },
  });
  if (running.length > 0) {
    const counts = await deps.db.entry.groupBy({
      by: ['tournamentId'],
      where: { status: 'ALIVE', tournamentId: { in: running.map((t) => t.id) } },
      _count: { _all: true },
    });
    const alive = new Map(counts.map((c) => [c.tournamentId, c._count._all]));
    running.sort(
      (a, b) =>
        (alive.get(b.id) ?? 0) - (alive.get(a.id) ?? 0) ||
        b.startAt.getTime() - a.startAt.getTime() ||
        a.id.localeCompare(b.id),
    );
    return running[0]!.id;
  }
  const fin = await deps.db.tournament.findFirst({
    where: { status: 'FINISHED' },
    orderBy: [{ endAt: 'desc' }, { id: 'asc' }],
    select: { id: true },
  });
  return fin?.id ?? null;
}

// ---------- stats ----------
export function getStats(deps: ServiceDeps): Promise<PublicStatsResponse> {
  return cached(deps.clock, 'stats', PUBLIC_CACHE_TTL_SECONDS.stats, async () => {
    const [players, alivePlayers, active, paid, featured] = await Promise.all([
      deps.db.user.count({ where: { role: 'PLAYER', isBanned: false } }),
      deps.db.entry.count({
        where: { status: 'ALIVE', tournament: { status: { in: [...ACTIVE] } } },
      }),
      deps.db.tournament.aggregate({
        where: { status: { in: [...ACTIVE] } },
        _count: { _all: true },
        _sum: { prizePool: true },
      }),
      deps.db.payout.aggregate({ where: { status: 'PAID' }, _sum: { amount: true } }),
      featuredTournamentId(deps),
    ]);
    return {
      players,
      alivePlayers,
      activeTournaments: active._count._all,
      prizePool: money(active._sum.prizePool ?? (0 as unknown as Prisma.Decimal)),
      prizesPaid: money(paid._sum.amount ?? (0 as unknown as Prisma.Decimal)),
      asset: PRIZE_ASSET,
      featuredTournamentId: featured,
    };
  });
}

// ---------- leaderboard top ----------
export function getLeaderboardTop(deps: ServiceDeps): Promise<PublicLeaderboardTopResponse> {
  return cached(
    deps.clock,
    'leaderboard-top',
    PUBLIC_CACHE_TTL_SECONDS.leaderboardTop,
    async () => {
      const id = await featuredTournamentId(deps);
      if (!id) return { tournament: null, items: [] };
      const [t, lb] = await Promise.all([
        deps.db.tournament.findUniqueOrThrow({ where: { id } }),
        getLeaderboard(deps, id, { limit: PUBLIC_LEADERBOARD_TOP_SIZE }),
      ]);
      return {
        tournament: {
          id: t.id,
          slug: t.slug,
          name: t.name,
          status: t.status as 'OPEN' | 'RUNNING' | 'FINISHED',
          aliveCount: lb.aliveCount,
          totalCount: lb.totalCount,
        },
        // userId отбрасывается: на главной только publicName.
        items: lb.items.map(({ userId: _userId, ...row }) => row),
      };
    },
  );
}

// ---------- running tournaments (GGG-162) ----------
export function getRunningTournaments(
  deps: ServiceDeps,
  q: PublicRunningTournamentsQuery,
): Promise<PublicRunningTournamentsResponse> {
  return cached(
    deps.clock,
    `tournaments-running:${q.limit}`,
    PUBLIC_CACHE_TTL_SECONDS.tournamentsRunning,
    async () => {
      const now = deps.clock.now();
      const tournaments = await deps.db.tournament.findMany({
        where: { status: 'RUNNING' },
        select: {
          id: true,
          slug: true,
          name: true,
          sport: true,
          startAt: true,
          prizePool: true,
          rounds: {
            where: { status: 'PENDING', lockAt: { gt: now } },
            select: { lockAt: true },
            orderBy: { lockAt: 'asc' },
            take: 1,
          },
        },
      });
      if (tournaments.length === 0) return { items: [] };
      const ids = tournaments.map((t) => t.id);
      const [totals, alives] = await Promise.all([
        deps.db.entry.groupBy({
          by: ['tournamentId'],
          where: { tournamentId: { in: ids } },
          _count: { _all: true },
        }),
        deps.db.entry.groupBy({
          by: ['tournamentId'],
          where: { tournamentId: { in: ids }, status: 'ALIVE' },
          _count: { _all: true },
        }),
      ]);
      const total = new Map(totals.map((c) => [c.tournamentId, c._count._all]));
      const alive = new Map(alives.map((c) => [c.tournamentId, c._count._all]));
      const rows = tournaments.map((t) => ({
        id: t.id,
        slug: t.slug,
        name: t.name,
        sport: t.sport,
        status: 'RUNNING' as const,
        startAt: t.startAt,
        prizePool: money(t.prizePool),
        asset: PRIZE_ASSET,
        aliveCount: alive.get(t.id) ?? 0,
        totalCount: total.get(t.id) ?? 0,
        nextLock: t.rounds[0]?.lockAt ?? null,
      }));
      // nextLockAt ↑ (null — в конце), startAt ↓, id ↑.
      rows.sort(
        (a, b) =>
          (a.nextLock === null ? 1 : 0) - (b.nextLock === null ? 1 : 0) ||
          (a.nextLock && b.nextLock ? a.nextLock.getTime() - b.nextLock.getTime() : 0) ||
          b.startAt.getTime() - a.startAt.getTime() ||
          a.id.localeCompare(b.id),
      );
      return {
        items: rows.slice(0, q.limit).map(({ nextLock, startAt, ...r }) => ({
          ...r,
          startAt: iso(startAt),
          nextLockAt: nextLock ? iso(nextLock) : null,
        })),
      };
    },
    // Элемент с прошедшим nextLockAt из кеша не отдаём (§4.1).
    (v, now) =>
      v.items.every(
        (i) => i.nextLockAt === null || new Date(i.nextLockAt).getTime() > now.getTime(),
      ),
  );
}
