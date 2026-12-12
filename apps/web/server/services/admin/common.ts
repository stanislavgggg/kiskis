import { Prisma, type Match, type Round, type Tournament } from '@kiskis/db';
import {
  ApiError,
  parseAuditMeta,
  type AdminActionName,
  type Clock,
  type PaginationQuery,
} from '@kiskis/shared';
import { iso, money, type Tx } from '../common';

export type AdminEntityType =
  'Match' | 'Round' | 'Tournament' | 'User' | 'Payout' | 'TrackingLink' | 'Competition';

/**
 * Ровно одна запись `AdminAuditLog` (API_CONTRACT §6). Вызывать внутри транзакции действия.
 * `meta` валидируется Zod-схемой action'а (PII-ключи отклоняются), время — `Clock`.
 */
export async function writeAudit(
  tx: Tx,
  clock: Clock,
  a: {
    actorId: string;
    action: AdminActionName;
    entityType: AdminEntityType;
    entityId: string;
    meta?: Record<string, unknown>;
  },
): Promise<void> {
  const meta = parseAuditMeta(a.action, a.meta ?? {});
  await tx.adminAuditLog.create({
    data: {
      actorId: a.actorId,
      action: a.action,
      entityType: a.entityType,
      entityId: a.entityId,
      meta: meta as Prisma.InputJsonValue,
      createdAt: clock.now(),
    },
  });
}

/** `{ items, nextCursor }` по keyset-курсору (id последней записи). `orderBy` должен быть детерминированным. */
export async function paginate<T extends { id: string }>(
  q: PaginationQuery,
  fetch: (args: { take: number; cursor?: { id: string }; skip?: number }) => Promise<T[]>,
): Promise<{ items: T[]; nextCursor: string | null }> {
  const rows = await fetch({
    take: q.limit + 1,
    ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
  });
  const hasMore = rows.length > q.limit;
  const items = hasMore ? rows.slice(0, q.limit) : rows;
  return { items, nextCursor: hasMore ? items[items.length - 1]!.id : null };
}

export function tournamentDto(t: Tournament) {
  return {
    id: t.id,
    slug: t.slug,
    name: t.name,
    sport: t.sport,
    prizePool: money(t.prizePool),
    prizePerWinner: t.prizePerWinner ? money(t.prizePerWinner) : null,
    status: t.status,
    startAt: iso(t.startAt),
    endAt: iso(t.endAt),
  };
}

export function roundDto(r: Round & { matches?: { id: string }[] }, matchIds?: string[]) {
  return {
    id: r.id,
    tournamentId: r.tournamentId,
    index: r.index,
    lockAt: iso(r.lockAt),
    status: r.status,
    needsAdminDecision: r.needsAdminDecision,
    postponedAt: r.postponedAt ? iso(r.postponedAt) : null,
    matchIds: matchIds ?? (r.matches ?? []).map((m) => m.id),
  };
}

export function matchDto(m: Match) {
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
  };
}

export const notFound = (what: string) => new ApiError('NOT_FOUND', `${what} not found`);

/** Сравнение значений для `changes` в аудите (даты — по времени). */
export function diffFields(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
): Record<string, { from: unknown; to: unknown }> {
  const out: Record<string, { from: unknown; to: unknown }> = {};
  for (const [k, to] of Object.entries(after)) {
    if (to === undefined) continue;
    const from = before[k];
    const eq =
      from instanceof Date && to instanceof Date ? from.getTime() === to.getTime() : from === to;
    if (!eq)
      out[k] = {
        from: from instanceof Date ? iso(from) : from,
        to: to instanceof Date ? iso(to) : to,
      };
  }
  return out;
}
