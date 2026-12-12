import { Prisma } from '@kiskis/db';
import {
  ATTENTION_REASONS,
  ATTENTION_RESULT_OVERDUE_MINUTES,
  ApiError,
  computeAttentionReasons,
  type AttentionInput,
  type AttentionReason,
} from '@kiskis/shared';
import { iso, type ServiceDeps, type Tx } from '../common';
import { notFound } from './common';

type Reader = ServiceDeps['db'] | Tx;

/** Связи, нужные элементу списка матчей (`adminMatchSchema`). */
export const matchInclude = {
  competition: { select: { id: true, name: true, type: true, logoUrl: true } },
  round: {
    select: {
      id: true,
      index: true,
      status: true,
      needsAdminDecision: true,
      tournamentId: true,
      tournament: { select: { name: true, status: true } },
    },
  },
} satisfies Prisma.MatchInclude;
export type MatchRow = Prisma.MatchGetPayload<{ include: typeof matchInclude }>;

export function attentionInputOf(m: MatchRow): AttentionInput {
  return {
    status: m.status,
    startsAt: m.startsAt,
    winner: m.winner,
    homeScore: m.homeScore,
    awayScore: m.awayScore,
    providerStatus: m.providerStatus,
    providerWinner: m.providerWinner,
    providerHomeScore: m.providerHomeScore,
    providerAwayScore: m.providerAwayScore,
    round: m.round
      ? {
          status: m.round.status,
          needsAdminDecision: m.round.needsAdminDecision,
          tournamentStatus: m.round.tournament.status,
        }
      : null,
  };
}

/** Элемент списка матчей (`adminMatchSchema`, API_CONTRACT «Match Center»). */
export function toMatchItem(m: MatchRow, now: Date, predictionsCount: number) {
  return {
    id: m.id,
    roundId: m.roundId,
    source: m.source,
    provider: m.provider,
    externalId: m.externalId,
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
    overriddenBy: m.overriddenBy,
    overriddenAt: m.overriddenAt ? iso(m.overriddenAt) : null,
    originalStartsAt: m.originalStartsAt ? iso(m.originalStartsAt) : null,
    competition: m.competition,
    season: m.season,
    stage: m.stage,
    venue: m.venue,
    round: m.round
      ? {
          id: m.round.id,
          index: m.round.index,
          status: m.round.status,
          needsAdminDecision: m.round.needsAdminDecision,
          tournamentId: m.round.tournamentId,
          tournamentName: m.round.tournament.name,
          tournamentStatus: m.round.tournament.status,
        }
      : null,
    predictionsCount,
    attentionReasons: computeAttentionReasons(attentionInputOf(m), now),
  };
}
export type MatchItem = ReturnType<typeof toMatchItem>;

/**
 * Учитываемые прогнозы: на матч от участий турнира его текущего раунда (SPEC §9 п.3). Прогнозы, оставшиеся
 * после исключения матча из раунда, не учитываются. Без раунда — 0.
 */
export async function predictionCounts(
  db: Reader,
  matchIds: string[],
): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (matchIds.length === 0) return out;
  const rows = await db.$queryRaw<{ matchId: string; c: number }[]>`
    SELECT p."matchId", COUNT(*)::int AS c
    FROM "Prediction" p
    JOIN "Match" m ON m."id" = p."matchId"
    JOIN "Round" r ON r."id" = m."roundId"
    JOIN "Entry" e ON e."id" = p."entryId" AND e."tournamentId" = r."tournamentId"
    WHERE p."matchId" = ANY(${matchIds}::text[])
    GROUP BY p."matchId"`;
  for (const r of rows) out.set(r.matchId, r.c);
  return out;
}

export async function matchItems(db: Reader, rows: MatchRow[], now: Date): Promise<MatchItem[]> {
  const counts = await predictionCounts(
    db,
    rows.map((r) => r.id),
  );
  return rows.map((r) => toMatchItem(r, now, counts.get(r.id) ?? 0));
}

export async function matchItemById(db: Reader, id: string, now: Date): Promise<MatchItem> {
  const row = await db.match.findUnique({ where: { id }, include: matchInclude });
  if (!row) throw notFound('Match');
  return (await matchItems(db, [row], now))[0]!;
}

/**
 * Матчи, у которых есть хотя бы одна причина очереди «Требует внимания» (условия — как в
 * `computeAttentionReasons`; причины для элемента всегда считает чистая функция). Время — `Clock.now()`.
 */
export async function attentionMatchIds(db: Reader, now: Date): Promise<string[]> {
  const overdueBefore = new Date(now.getTime() - ATTENTION_RESULT_OVERDUE_MINUTES * 60_000);
  const rows = await db.$queryRaw<{ id: string }[]>(Prisma.sql`
    SELECT m."id"
    FROM "Match" m
    LEFT JOIN "Round" r ON r."id" = m."roundId"
    LEFT JOIN "Tournament" t ON t."id" = r."tournamentId"
    WHERE
      (m."status" IN ('SCHEDULED', 'LIVE') AND m."startsAt" <= ${overdueBefore})
      OR (m."providerStatus" IN ('POSTPONED', 'SUSPENDED') AND m."status" NOT IN ('FINISHED', 'CANCELLED'))
      OR (m."providerStatus" = 'FINISHED' AND m."providerWinner" IS NOT NULL AND (
            m."status" <> 'FINISHED'
            OR m."winner" IS DISTINCT FROM m."providerWinner"
            OR (m."homeScore" IS NOT NULL AND m."awayScore" IS NOT NULL
                AND m."providerHomeScore" IS NOT NULL AND m."providerAwayScore" IS NOT NULL
                AND (m."homeScore" <> m."providerHomeScore" OR m."awayScore" <> m."providerAwayScore"))))
      OR (m."status" <> 'CANCELLED' AND (
            m."providerStatus" IN ('CANCELLED', 'ABANDONED')
            OR (m."providerStatus" = 'AWARDED' AND m."providerWinner" IS NULL)))
      OR (m."status" = 'CANCELLED' AND r."status" IN ('PENDING', 'LOCKED') AND t."status" IN ('OPEN', 'RUNNING'))
      OR (r."status" IN ('PENDING', 'LOCKED') AND r."needsAdminDecision")`);
  return rows.map((r) => r.id);
}

export const emptyReasonCounts = (): Record<AttentionReason, number> =>
  Object.fromEntries(ATTENTION_REASONS.map((r) => [r, 0])) as Record<AttentionReason, number>;

export function assertDate(v: string, field = 'date'): Date {
  const d = new Date(`${v}T00:00:00.000Z`);
  if (Number.isNaN(d.getTime())) throw new ApiError('VALIDATION_ERROR', `Invalid ${field}`);
  return d;
}
