import type { Prisma } from '@kiskis/db';
import {
  MATCH_HISTORY_LIMIT,
  computeAttentionReasons,
  type adminMatchesDaysQuerySchema,
  type adminMatchesQuerySchema,
} from '@kiskis/shared';
import type { z } from 'zod';
import { iso, type ServiceDeps } from '../common';
import { notFound, paginate } from './common';
import {
  assertDate,
  attentionInputOf,
  attentionMatchIds,
  emptyReasonCounts,
  matchInclude,
  matchItems,
  matchItemById,
} from './matchView';

type ListQuery = z.infer<typeof adminMatchesQuerySchema>;
type DaysQuery = z.infer<typeof adminMatchesDaysQuerySchema>;

const DAY_MS = 86_400_000;
const startOfUtcDay = (d: Date) =>
  new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));

/** Фильтры, общие для списка и вида по дням (все комбинируются через И). */
type FilterQuery = Omit<ListQuery, 'limit' | 'cursor' | 'date' | 'period' | 'sort'>;

async function filtersToWhere(
  deps: ServiceDeps,
  q: FilterQuery,
  now: Date,
): Promise<Prisma.MatchWhereInput[]> {
  const and: Prisma.MatchWhereInput[] = [];
  if (q.sport) and.push({ sport: q.sport });
  if (q.competitionId)
    and.push({ competitionId: q.competitionId === 'none' ? null : q.competitionId });
  if (q.stage) and.push({ stage: q.stage });
  if (q.team)
    and.push({
      OR: [
        { home: { contains: q.team, mode: 'insensitive' } },
        { away: { contains: q.team, mode: 'insensitive' } },
      ],
    });
  if (q.q)
    and.push({
      OR: [
        { home: { contains: q.q, mode: 'insensitive' } },
        { away: { contains: q.q, mode: 'insensitive' } },
        { league: { contains: q.q, mode: 'insensitive' } },
        { stage: { contains: q.q, mode: 'insensitive' } },
        { competition: { name: { contains: q.q, mode: 'insensitive' } } },
      ],
    });
  if (q.status) and.push({ status: q.status });
  if (q.assignment) and.push({ roundId: q.assignment === 'free' ? null : { not: null } });
  if (q.league) and.push({ league: { contains: q.league, mode: 'insensitive' } });
  if (q.source) and.push({ source: q.source });
  if (q.roundId) and.push({ roundId: q.roundId });
  if (q.unassigned === 'true') and.push({ roundId: null });
  if (q.attention === 'true') and.push({ id: { in: await attentionMatchIds(deps.db, now) } });
  return and;
}

/** Мастер-таблица Match Center (API_CONTRACT «Список матчей»). */
export async function listMatches(deps: ServiceDeps, q: ListQuery) {
  const now = deps.clock.now();
  const and = await filtersToWhere(deps, q, now);
  const today = startOfUtcDay(now);
  if (q.date) {
    const from = assertDate(q.date);
    and.push({ startsAt: { gte: from, lt: new Date(from.getTime() + DAY_MS) } });
  } else if (q.period === 'past') and.push({ startsAt: { lt: today } });
  else if (q.period === 'today')
    and.push({ startsAt: { gte: today, lt: new Date(today.getTime() + DAY_MS) } });
  else if (q.period === 'future')
    and.push({ startsAt: { gte: new Date(today.getTime() + DAY_MS) } });

  // По умолчанию: today/future и очередь — по возрастанию, иначе — по убыванию (как до GGG-117).
  const dir =
    q.sort ??
    (q.period === 'today' || q.period === 'future' || q.attention === 'true' ? 'asc' : 'desc');
  const page = await paginate(q, (args) =>
    deps.db.match.findMany({
      ...args,
      where: { AND: and },
      include: matchInclude,
      orderBy: [{ startsAt: dir }, { id: dir }],
    }),
  );
  return { items: await matchItems(deps.db, page.items, now), nextCursor: page.nextCursor };
}

/** Вид по дням (UTC): счётчики по статусам, в раунде, «требует внимания». Только дни, где есть матчи. */
export async function listMatchDays(deps: ServiceDeps, q: DaysQuery) {
  const now = deps.clock.now();
  const from = assertDate(q.from, 'from');
  const to = new Date(assertDate(q.to, 'to').getTime() + DAY_MS);
  const and = await filtersToWhere(deps, q, now);
  and.push({ startsAt: { gte: from, lt: to } });
  const rows = await deps.db.match.findMany({
    where: { AND: and },
    select: { id: true, startsAt: true, status: true, roundId: true },
  });
  const attention = new Set(await attentionMatchIds(deps.db, now));
  const days = new Map<
    string,
    {
      date: string;
      total: number;
      byStatus: Record<'SCHEDULED' | 'LIVE' | 'FINISHED' | 'CANCELLED', number>;
      inRound: number;
      attention: number;
    }
  >();
  for (const r of rows) {
    const date = iso(r.startsAt).slice(0, 10);
    let d = days.get(date);
    if (!d) {
      d = {
        date,
        total: 0,
        byStatus: { SCHEDULED: 0, LIVE: 0, FINISHED: 0, CANCELLED: 0 },
        inRound: 0,
        attention: 0,
      };
      days.set(date, d);
    }
    d.total++;
    d.byStatus[r.status]++;
    if (r.roundId) d.inRound++;
    if (attention.has(r.id)) d.attention++;
  }
  return { items: [...days.values()].sort((a, b) => a.date.localeCompare(b.date)) };
}

/** Счётчики очереди «Требует внимания» по всей очереди (матч с двумя причинами — один раз в `total`). */
export async function attentionSummary(deps: ServiceDeps) {
  const now = deps.clock.now();
  const ids = await attentionMatchIds(deps.db, now);
  const rows = ids.length
    ? await deps.db.match.findMany({ where: { id: { in: ids } }, include: matchInclude })
    : [];
  const byReason = emptyReasonCounts();
  let total = 0;
  for (const m of rows) {
    const reasons = computeAttentionReasons(attentionInputOf(m), now);
    if (reasons.length === 0) continue;
    total++;
    for (const r of reasons) byReason[r]++;
  }
  return { total, byReason };
}

/** Карточка матча (API_CONTRACT «Карточка матча»). Без идентификаторов, имён и email игроков. */
export async function getMatchCard(deps: ServiceDeps, id: string) {
  const now = deps.clock.now();
  const row = await deps.db.match.findUnique({
    where: { id },
    include: {
      ...matchInclude,
      round: {
        select: {
          ...matchInclude.round.select,
          lockAt: true,
          tournament: { select: { name: true, status: true, sport: true } },
        },
      },
    },
  });
  if (!row) throw notFound('Match');
  const match = (await matchItems(deps.db, [row], now))[0]!;

  const providerSnapshot = row.providerStatus
    ? {
        status: row.providerStatus,
        startsAt: row.providerStartsAt ? iso(row.providerStartsAt) : null,
        winner: row.providerWinner,
        homeScore: row.providerHomeScore,
        awayScore: row.providerAwayScore,
        syncedAt: row.providerSyncedAt ? iso(row.providerSyncedAt) : null,
      }
    : null;

  const usage = {
    round: row.round
      ? {
          id: row.round.id,
          index: row.round.index,
          status: row.round.status,
          lockAt: iso(row.round.lockAt),
          needsAdminDecision: row.round.needsAdminDecision,
        }
      : null,
    tournament: row.round
      ? {
          id: row.round.tournamentId,
          name: row.round.tournament.name,
          status: row.round.tournament.status,
          sport: row.round.tournament.sport,
        }
      : null,
  };

  const all = await deps.db.prediction.findMany({
    where: { matchId: id },
    select: { pick: true, skillScore: true, entry: { select: { tournamentId: true } } },
  });
  const counted = row.round
    ? all.filter((p) => p.entry.tournamentId === row.round!.tournamentId)
    : [];
  const predictions = {
    total: counted.length,
    HOME: counted.filter((p) => p.pick === 'HOME').length,
    DRAW: counted.filter((p) => p.pick === 'DRAW').length,
    AWAY: counted.filter((p) => p.pick === 'AWAY').length,
    withSkillScore: counted.filter((p) => p.skillScore !== null).length,
    excluded: all.length - counted.length,
  };

  const [audit, sync] = await Promise.all([
    deps.db.adminAuditLog.findMany({
      where: { entityType: 'Match', entityId: id },
      include: { actor: { select: { id: true, email: true } } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: MATCH_HISTORY_LIMIT,
    }),
    deps.db.matchSyncLog.findMany({
      where: { matchId: id },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: MATCH_HISTORY_LIMIT,
    }),
  ]);
  const history = [
    ...audit.map((a) => ({
      source: 'ADMIN' as const,
      at: iso(a.createdAt),
      action: a.action,
      actor: { id: a.actor.id, email: a.actor.email },
      meta: a.meta,
    })),
    ...sync.map((s) => ({
      source: 'SYNC' as const,
      at: iso(s.createdAt),
      kind: s.kind,
      trigger: s.trigger,
      changes: s.changes as Record<string, { from: unknown; to: unknown }>,
    })),
  ]
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, MATCH_HISTORY_LIMIT);

  return { match, providerSnapshot, usage, predictions, history };
}

export { matchItemById };
