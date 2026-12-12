import type { Round, Tournament } from '@kiskis/db';
import { ApiError, PRIZE_ASSET, publicName, type TournamentDetail } from '@kiskis/shared';
import { queueLive } from '../live/collect';
import { isUniqueViolation, iso, money, type ServiceDeps } from './common';

type TournamentListItem = Omit<TournamentDetail, 'rounds' | 'winners'>;

const roundBrief = (r: Round) => ({
  id: r.id,
  index: r.index,
  lockAt: iso(r.lockAt),
  status: r.status,
});

/** `currentRound` — раунд с минимальным index в PENDING/LOCKED (API_CONTRACT §2). */
export function pickCurrentRound(rounds: Round[]): Round | null {
  const open = rounds.filter((r) => r.status === 'PENDING' || r.status === 'LOCKED');
  return open.reduce<Round | null>(
    (min, r) => (min === null || r.index < min.index ? r : min),
    null,
  );
}

function toListItem(
  t: Tournament,
  rounds: Round[],
  alive: number,
  total: number,
): TournamentListItem {
  const cur = pickCurrentRound(rounds);
  return {
    id: t.id,
    slug: t.slug,
    name: t.name,
    sport: t.sport,
    prizePool: money(t.prizePool),
    asset: PRIZE_ASSET,
    status: t.status,
    startAt: iso(t.startAt),
    endAt: iso(t.endAt),
    aliveCount: alive,
    totalCount: total,
    currentRound: cur ? roundBrief(cur) : null,
  };
}

async function counts(deps: ServiceDeps, tournamentIds: string[]) {
  const rows = await deps.db.entry.groupBy({
    by: ['tournamentId', 'status'],
    where: { tournamentId: { in: tournamentIds } },
    _count: { _all: true },
  });
  const map = new Map<string, { alive: number; total: number }>();
  for (const r of rows) {
    const c = map.get(r.tournamentId) ?? { alive: 0, total: 0 };
    c.total += r._count._all;
    if (r.status === 'ALIVE') c.alive += r._count._all;
    map.set(r.tournamentId, c);
  }
  return (id: string) => map.get(id) ?? { alive: 0, total: 0 };
}

export async function listTournaments(deps: ServiceDeps, q: { limit: number; cursor?: string }) {
  const rows = await deps.db.tournament.findMany({
    where: { status: { in: ['OPEN', 'RUNNING', 'FINISHED'] } },
    include: { rounds: true },
    orderBy: [{ startAt: 'desc' }, { id: 'asc' }],
    take: q.limit + 1,
    ...(q.cursor ? { cursor: { id: q.cursor }, skip: 0 } : {}),
  });
  const page = rows.slice(0, q.limit);
  const c = await counts(
    deps,
    page.map((t) => t.id),
  );
  return {
    items: page.map((t) => toListItem(t, t.rounds, c(t.id).alive, c(t.id).total)),
    nextCursor: rows.length > q.limit ? (rows[q.limit]?.id ?? null) : null,
  };
}

/** Турнир, видимый игроку: `DRAFT` — 404 (чтение и join). */
export async function getVisibleTournament(deps: ServiceDeps, id: string) {
  const t = await deps.db.tournament.findUnique({ where: { id } });
  if (!t || t.status === 'DRAFT') throw new ApiError('NOT_FOUND', 'Tournament not found');
  return t;
}

export async function getTournamentDetail(
  deps: ServiceDeps,
  id: string,
): Promise<TournamentDetail> {
  await getVisibleTournament(deps, id);
  const t = await deps.db.tournament.findUniqueOrThrow({
    where: { id },
    include: {
      rounds: {
        orderBy: { index: 'asc' },
        include: { matches: { orderBy: [{ startsAt: 'asc' }, { id: 'asc' }] } },
      },
      entries: {
        where: { status: 'WINNER' },
        include: { user: { select: { id: true, displayName: true } } },
      },
    },
  });
  const c = (await counts(deps, [id]))(id);
  return {
    ...toListItem(t, t.rounds, c.alive, c.total),
    rounds: t.rounds.map((r) => ({
      ...roundBrief(r),
      postponedAt: r.postponedAt ? iso(r.postponedAt) : null,
      matches: r.matches.map((m) => ({
        id: m.id,
        sport: m.sport,
        league: m.league,
        home: m.home,
        away: m.away,
        homeLogoUrl: m.homeLogoUrl,
        awayLogoUrl: m.awayLogoUrl,
        startsAt: iso(m.startsAt),
        status: m.status,
        winner: m.winner,
        homeScore: m.homeScore,
        awayScore: m.awayScore,
      })),
    })),
    winners: t.entries.map((e) => ({ userId: e.user.id, publicName: publicName(e.user) })),
  };
}

/**
 * Вступление (SPEC §9 п.6). Порядок проверок: DRAFT → 404; повторное вступление в тот же турнир → ALREADY_JOINED;
 * статус ≠ OPEN → TOURNAMENT_NOT_OPEN; другой активный (`ALIVE` в OPEN/RUNNING) → ACTIVE_TOURNAMENT_EXISTS.
 * Бан проверяется выше (USER_BANNED). Гонка двойного клика закрывается unique(userId, tournamentId).
 */
export async function joinTournament(
  deps: ServiceDeps,
  userId: string,
  tournamentId: string,
  attempt = 0,
): Promise<{ entry: { id: string; tournamentId: string; status: string } }> {
  const t = await getVisibleTournament(deps, tournamentId);
  try {
    return await deps.db.$transaction(
      async (tx) => {
        const existing = await tx.entry.findUnique({
          where: { userId_tournamentId: { userId, tournamentId } },
        });
        if (existing) throw new ApiError('ALREADY_JOINED', 'Already joined this tournament');
        const fresh = await tx.tournament.findUniqueOrThrow({
          where: { id: t.id },
          select: { status: true },
        });
        if (fresh.status !== 'OPEN')
          throw new ApiError('TOURNAMENT_NOT_OPEN', 'Tournament is not open for joining');
        const active = await tx.entry.findFirst({
          where: { userId, status: 'ALIVE', tournament: { status: { in: ['OPEN', 'RUNNING'] } } },
          select: { id: true },
        });
        if (active)
          throw new ApiError('ACTIVE_TOURNAMENT_EXISTS', 'You already have an active tournament');
        const entry = await tx.entry.create({ data: { userId, tournamentId } });
        queueLive({ tournamentId, kind: 'entries' });
        return { entry: { id: entry.id, tournamentId, status: entry.status } };
      },
      { isolationLevel: 'Serializable' },
    );
  } catch (e) {
    if (isUniqueViolation(e))
      throw new ApiError('ALREADY_JOINED', 'Already joined this tournament');
    // Serializable: параллельные join в два турнира — один из них откатится (P2034), повторная проверка даст чистый 409.
    if (typeof e === 'object' && e && (e as { code?: string }).code === 'P2034' && attempt < 3) {
      return joinTournament(deps, userId, tournamentId, attempt + 1);
    }
    throw e;
  }
}

export async function getMyEntry(deps: ServiceDeps, userId: string, tournamentId: string) {
  await getVisibleTournament(deps, tournamentId);
  const entry = await deps.db.entry.findUnique({
    where: { userId_tournamentId: { userId, tournamentId } },
    include: {
      predictions: {
        include: { match: { select: { roundId: true } } },
        orderBy: { createdAt: 'asc' },
      },
    },
  });
  if (!entry) throw new ApiError('NOT_FOUND', 'You are not participating in this tournament');
  return {
    id: entry.id,
    status: entry.status,
    eliminatedInRound: entry.eliminatedInRound,
    eliminationReason: entry.eliminationReason,
    predictions: entry.predictions.map((p) => ({
      matchId: p.matchId,
      roundId: p.match.roundId,
      pick: p.pick,
      skillScore: p.skillScore,
      updatedAt: iso(p.updatedAt),
    })),
  };
}
