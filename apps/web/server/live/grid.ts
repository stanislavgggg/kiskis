import {
  ApiError,
  PRIZE_ASSET,
  arePicksOpen,
  arePicksRevealed,
  computeHoldReason,
  computeMyMatchOutcome,
  computeMyRoundResult,
  computeRoundPhase,
  isInPlayInRound,
  publicName,
  roundPicksQuerySchema,
  roundPicksResponseSchema,
  tournamentGridResponseSchema,
  type GridMatch,
  type GridMy,
  type RoundPicksResponse,
  type TournamentGridResponse,
} from '@kiskis/shared';
import type { z } from 'zod';
import { iso, type ServiceDeps } from '../services/common';

// Сетка турнира, мои исходы и пики других (API_CONTRACT §2.1, SPEC §11.2). Сборка ответа — чистая функция
// `assembleGrid` (unit-тесты без БД); загрузка — `loadGridSource`. Время — только `Clock`, без PII.

type Pick = 'HOME' | 'DRAW' | 'AWAY';
type MatchStatus = 'SCHEDULED' | 'LIVE' | 'FINISHED' | 'CANCELLED';
type RoundStatus = 'PENDING' | 'LOCKED' | 'SETTLED';
type EntryStatus = 'ALIVE' | 'ELIMINATED' | 'WINNER';
type Reason = 'ROUND' | 'BAN';

export interface GridSrcMatch {
  id: string;
  sport: 'FOOTBALL' | 'BASKETBALL';
  status: MatchStatus;
  startsAt: Date;
  originalStartsAt: Date | null;
  league: string;
  competition: {
    id: string;
    name: string;
    type: 'LEAGUE' | 'CUP';
    country: string | null;
    logoUrl: string | null;
  } | null;
  stage: string | null;
  venue: string | null;
  home: string;
  away: string;
  homeLogoUrl: string | null;
  awayLogoUrl: string | null;
  homeScore: number | null;
  awayScore: number | null;
  winner: Pick | null;
}

export interface GridSrcRound {
  id: string;
  index: number;
  status: RoundStatus;
  lockAt: Date;
  postponedAt: Date | null;
  needsAdminDecision: boolean;
  matches: GridSrcMatch[];
}

export interface EntryGroup {
  status: EntryStatus;
  eliminatedInRound: number | null;
  eliminationReason: Reason | null;
  count: number;
}

export interface PickCount {
  total: number;
  HOME: number;
  DRAW: number;
  AWAY: number;
}

export interface GridViewer {
  status: EntryStatus;
  eliminatedInRound: number | null;
  eliminationReason: Reason | null;
  picks: Map<string, { pick: Pick; skillScore: string | null }>;
}

export interface GridSource {
  now: Date;
  tournament: {
    id: string;
    slug: string;
    name: string;
    sport: 'FOOTBALL' | 'BASKETBALL';
    status: 'OPEN' | 'RUNNING' | 'FINISHED';
    prizePool: string;
  };
  entryGroups: EntryGroup[];
  /** `publicName` победителей, порядок ↑. */
  winners: string[];
  rounds: GridSrcRound[];
  /** Учитываемые прогнозы по матчам (участия турнира раунда). Пустой матч — нули. */
  pickCounts: Map<string, PickCount>;
  viewer: GridViewer | null;
}

const byStart = (a: GridSrcMatch, b: GridSrcMatch) =>
  a.startsAt.getTime() - b.startsAt.getTime() || a.id.localeCompare(b.id);

/** `currentRound` (API_CONTRACT §2): минимальный index в PENDING/LOCKED. */
export function currentRoundId(
  rounds: ReadonlyArray<{ id: string; index: number; status: RoundStatus }>,
): string | null {
  let best: { id: string; index: number } | null = null;
  for (const r of rounds)
    if ((r.status === 'PENDING' || r.status === 'LOCKED') && (!best || r.index < best.index))
      best = r;
  return best?.id ?? null;
}

/** Агрегаты прошли/выбыли/исключены для раунда (определения — API_CONTRACT §2.1). */
export function roundAggregates(groups: readonly EntryGroup[], roundIndex: number) {
  let inPlay = 0;
  let eliminated = 0;
  let banned = 0;
  for (const g of groups) {
    if (isInPlayInRound(g, roundIndex)) inPlay += g.count;
    if (g.status === 'ELIMINATED' && g.eliminatedInRound === roundIndex) {
      if (g.eliminationReason === 'ROUND') eliminated += g.count;
      else if (g.eliminationReason === 'BAN') banned += g.count;
    }
  }
  return { inPlay, eliminated, banned, survived: inPlay - eliminated - banned };
}

export function lastSettledIndex(
  rounds: ReadonlyArray<{ index: number; status: RoundStatus }>,
): number | null {
  const idx = rounds.filter((r) => r.status === 'SETTLED').map((r) => r.index);
  return idx.length ? Math.max(...idx) : null;
}

/** Состояние раунда для функций фазы/видимости. */
export const phaseInput = (
  r: Pick2<GridSrcRound, 'status' | 'lockAt' | 'needsAdminDecision'>,
  tournamentStatus: 'DRAFT' | 'OPEN' | 'RUNNING' | 'FINISHED',
) => ({
  status: r.status,
  lockAt: r.lockAt,
  needsAdminDecision: r.needsAdminDecision,
  tournamentStatus,
});
type Pick2<T, K extends keyof T> = { [P in K]: T[P] };

function gridMatch(m: GridSrcMatch, revealed: boolean, counts: PickCount | undefined): GridMatch {
  const c = counts ?? { total: 0, HOME: 0, DRAW: 0, AWAY: 0 };
  const hasScore = m.status === 'LIVE' || m.status === 'FINISHED';
  return {
    id: m.id,
    sport: m.sport,
    status: m.status,
    startsAt: iso(m.startsAt),
    originalStartsAt: m.originalStartsAt ? iso(m.originalStartsAt) : null,
    league: m.competition?.name ?? m.league,
    competition: m.competition,
    stage: m.stage,
    venue: m.venue,
    home: m.home,
    away: m.away,
    homeLogoUrl: m.homeLogoUrl,
    awayLogoUrl: m.awayLogoUrl,
    homeScore: hasScore ? m.homeScore : null,
    awayScore: hasScore ? m.awayScore : null,
    winner: m.status === 'FINISHED' ? m.winner : null,
    // До раскрытия распределение 1/X/2 не выводится нигде (в т.ч. в событиях SSE).
    picks: revealed
      ? { revealed: true, total: c.total, HOME: c.HOME, DRAW: c.DRAW, AWAY: c.AWAY }
      : { revealed: false, total: c.total, HOME: null, DRAW: null, AWAY: null },
  };
}

/** Чистая сборка тела `GET .../grid` (и снимка SSE). */
export function assembleGrid(src: GridSource): TournamentGridResponse {
  const { now, tournament } = src;
  const rounds = [...src.rounds].sort((a, b) => a.index - b.index);
  const aliveCount = src.entryGroups
    .filter((g) => g.status === 'ALIVE')
    .reduce((s, g) => s + g.count, 0);
  const totalCount = src.entryGroups.reduce((s, g) => s + g.count, 0);
  const settledLast = lastSettledIndex(rounds);

  const outRounds = rounds.map((r) => {
    const pi = phaseInput(r, tournament.status);
    const phase = computeRoundPhase(pi, now);
    const matches = [...r.matches].sort(byStart);
    const revealed = arePicksRevealed(pi, now);
    const agg = r.status === 'SETTLED' ? roundAggregates(src.entryGroups, r.index) : null;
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
      picksOpen: arePicksOpen(pi, now),
      picksRevealed: revealed,
      matches: matches.map((m) => gridMatch(m, revealed, src.pickCounts.get(m.id))),
      survivedCount: agg ? agg.survived : null,
      eliminatedCount: agg ? agg.eliminated : null,
      bannedCount: agg ? agg.banned : null,
    };
  });

  let my: GridMy | null = null;
  if (src.viewer) {
    const v = src.viewer;
    my = {
      status: v.status,
      eliminatedInRound: v.eliminatedInRound,
      eliminationReason: v.eliminationReason,
      rounds: rounds.map((r) => {
        const result = computeMyRoundResult({
          entry: v,
          round: { index: r.index, status: r.status },
          lastSettledIndex: settledLast,
        });
        const picksOpen = arePicksOpen(phaseInput(r, tournament.status), now);
        return {
          roundId: r.id,
          result,
          matches: [...r.matches].sort(byStart).map((m) => {
            const p = v.picks.get(m.id) ?? null;
            return {
              matchId: m.id,
              pick: p?.pick ?? null,
              skillScore: p?.skillScore ?? null,
              outcome: computeMyMatchOutcome({
                roundResult: result,
                picksOpen,
                match: { status: m.status, winner: m.winner },
                pick: p?.pick ?? null,
              }),
            };
          }),
        };
      }),
    };
  }

  return {
    serverNow: iso(now),
    tournament: {
      id: tournament.id,
      slug: tournament.slug,
      name: tournament.name,
      sport: tournament.sport,
      status: tournament.status,
      prizePool: tournament.prizePool,
      asset: PRIZE_ASSET,
      aliveCount,
      totalCount,
      currentRoundId: currentRoundId(rounds),
      winners: src.winners.map((n) => ({ publicName: n })),
    },
    rounds: outRounds,
    my,
  };
}

// ---------- Загрузка ----------
/** Турнир по `id` или `slug`; `DRAFT` и отсутствующий — 404 (API_CONTRACT §2.1). */
export async function findVisibleTournament(deps: ServiceDeps, ref: string) {
  const t = await deps.db.tournament.findFirst({
    where: { OR: [{ id: ref }, { slug: ref }] },
  });
  if (!t || t.status === 'DRAFT') throw new ApiError('NOT_FOUND', 'Tournament not found');
  return t as typeof t & { status: 'OPEN' | 'RUNNING' | 'FINISHED' };
}

export async function loadGridSource(
  deps: ServiceDeps,
  tournamentRef: string,
  viewerUserId: string | null,
): Promise<GridSource> {
  const t = await findVisibleTournament(deps, tournamentRef);
  const now = deps.clock.now();
  const [rounds, groups, winners, pickRows, viewerEntry] = await Promise.all([
    deps.db.round.findMany({
      where: { tournamentId: t.id },
      orderBy: { index: 'asc' },
      include: { matches: { include: { competition: true } } },
    }),
    deps.db.entry.groupBy({
      by: ['status', 'eliminatedInRound', 'eliminationReason'],
      where: { tournamentId: t.id },
      _count: { _all: true },
    }),
    deps.db.entry.findMany({
      where: { tournamentId: t.id, status: 'WINNER' },
      select: { user: { select: { id: true, displayName: true } } },
    }),
    deps.db.prediction.groupBy({
      by: ['matchId', 'pick'],
      where: { entry: { tournamentId: t.id }, match: { round: { tournamentId: t.id } } },
      _count: { _all: true },
    }),
    viewerUserId
      ? deps.db.entry.findUnique({
          where: { userId_tournamentId: { userId: viewerUserId, tournamentId: t.id } },
          include: { predictions: { select: { matchId: true, pick: true, skillScore: true } } },
        })
      : Promise.resolve(null),
  ]);

  const pickCounts = new Map<string, PickCount>();
  for (const row of pickRows) {
    const c = pickCounts.get(row.matchId) ?? { total: 0, HOME: 0, DRAW: 0, AWAY: 0 };
    c.total += row._count._all;
    c[row.pick] += row._count._all;
    pickCounts.set(row.matchId, c);
  }

  return {
    now,
    tournament: {
      id: t.id,
      slug: t.slug,
      name: t.name,
      sport: t.sport,
      status: t.status,
      prizePool: t.prizePool.toFixed(2),
    },
    entryGroups: groups.map((g) => ({
      status: g.status,
      eliminatedInRound: g.eliminatedInRound,
      eliminationReason: g.eliminationReason,
      count: g._count._all,
    })),
    winners: winners.map((w) => publicName(w.user)).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
    rounds: rounds.map((r) => ({
      id: r.id,
      index: r.index,
      status: r.status,
      lockAt: r.lockAt,
      postponedAt: r.postponedAt,
      needsAdminDecision: r.needsAdminDecision,
      matches: r.matches.map((m) => ({
        id: m.id,
        sport: m.sport,
        status: m.status,
        startsAt: m.startsAt,
        originalStartsAt: m.originalStartsAt,
        league: m.league,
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
        homeScore: m.homeScore,
        awayScore: m.awayScore,
        winner: m.winner,
      })),
    })),
    pickCounts,
    viewer: viewerEntry
      ? {
          status: viewerEntry.status,
          eliminatedInRound: viewerEntry.eliminatedInRound,
          eliminationReason: viewerEntry.eliminationReason,
          picks: new Map(
            viewerEntry.predictions.map((p) => [
              p.matchId,
              { pick: p.pick, skillScore: p.skillScore },
            ]),
          ),
        }
      : null,
  };
}

/** `GET /api/tournaments/:id/grid` и снимок SSE (одно тело, ответ проходит strict-схему). */
export async function getTournamentGrid(
  deps: ServiceDeps,
  tournamentRef: string,
  viewerUserId: string | null,
): Promise<TournamentGridResponse> {
  return tournamentGridResponseSchema.parse(
    assembleGrid(await loadGridSource(deps, tournamentRef, viewerUserId)),
  );
}

/** Данные события SSE `match`: матч и мой пик/исход; `null` — матча в сетке нет (убран из раунда). */
export function matchEventFromGrid(grid: TournamentGridResponse, matchId: string) {
  for (const r of grid.rounds) {
    const match = r.matches.find((m) => m.id === matchId);
    if (match) {
      const my = grid.my?.rounds
        .find((x) => x.roundId === r.id)
        ?.matches.find((x) => x.matchId === matchId);
      return { serverNow: grid.serverNow, roundId: r.id, match, my: my ?? null };
    }
  }
  return null;
}

// ---------- Пики игроков раунда ----------
type PicksQuery = z.infer<typeof roundPicksQuerySchema>;

function decodeOffset(cursor: string | undefined): number {
  if (!cursor) return 0;
  const m = /^o(\d{1,9})$/.exec(Buffer.from(cursor, 'base64url').toString('utf8'));
  if (!m) throw new ApiError('VALIDATION_ERROR', 'Invalid cursor');
  return Number(m[1]);
}
const encodeOffset = (n: number) => Buffer.from(`o${n}`, 'utf8').toString('base64url');

/** `GET /api/tournaments/:id/rounds/:roundId/picks` (SPEC §11.2 п.7). Не раскрыто — 200 с пустым списком. */
export async function getRoundPicks(
  deps: ServiceDeps,
  tournamentRef: string,
  roundId: string,
  query: PicksQuery,
  viewerUserId: string | null,
): Promise<RoundPicksResponse> {
  const t = await findVisibleTournament(deps, tournamentRef);
  const round = await deps.db.round.findFirst({
    where: { id: roundId, tournamentId: t.id },
    include: { matches: { select: { id: true, startsAt: true } } },
  });
  if (!round) throw new ApiError('NOT_FOUND', 'Round not found');
  const now = deps.clock.now();
  const pi = phaseInput(round, t.status);
  const revealed = arePicksRevealed(pi, now);
  const base = { roundId: round.id, revealed, revealAt: iso(round.lockAt) };
  if (!revealed) return roundPicksResponseSchema.parse({ ...base, items: [], nextCursor: null });

  const offset = decodeOffset(query.cursor);
  const inPlayWhere = {
    tournamentId: t.id,
    OR: [
      { status: { in: ['ALIVE', 'WINNER'] as ('ALIVE' | 'WINNER')[] } },
      { status: 'ELIMINATED' as const, eliminatedInRound: { gte: round.index } },
    ],
  };
  const [entries, allRounds] = await Promise.all([
    deps.db.entry.findMany({
      where: inPlayWhere,
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      skip: offset,
      take: query.limit + 1,
      include: { user: { select: { id: true, displayName: true } } },
    }),
    deps.db.round.findMany({
      where: { tournamentId: t.id },
      select: { index: true, status: true },
    }),
  ]);
  const page = entries.slice(0, query.limit);
  const matchIds = [...round.matches]
    .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime() || a.id.localeCompare(b.id))
    .map((m) => m.id);
  const preds = await deps.db.prediction.findMany({
    where: { entryId: { in: page.map((e) => e.id) }, matchId: { in: matchIds } },
    select: { entryId: true, matchId: true, pick: true },
  });
  const byEntry = new Map<string, Map<string, Pick>>();
  for (const p of preds) {
    const m = byEntry.get(p.entryId) ?? new Map<string, Pick>();
    m.set(p.matchId, p.pick);
    byEntry.set(p.entryId, m);
  }
  const settledLast = lastSettledIndex(allRounds);
  return roundPicksResponseSchema.parse({
    ...base,
    items: page.map((e) => ({
      publicName: publicName(e.user),
      isMe: viewerUserId !== null && e.userId === viewerUserId,
      result: computeMyRoundResult({
        entry: e,
        round: { index: round.index, status: round.status },
        lastSettledIndex: settledLast,
      }),
      picks: matchIds.map((id) => ({ matchId: id, pick: byEntry.get(e.id)?.get(id) ?? null })),
    })),
    nextCursor: entries.length > query.limit ? encodeOffset(offset + query.limit) : null,
  });
}
