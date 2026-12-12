import type { Competition, Prisma } from '@kiskis/db';
import {
  getProviderUsage,
  syncCompetition,
  type ProviderCompetition,
  type SportsProvider,
} from '@kiskis/engine';
import {
  ApiError,
  CATALOG_MAX_ITEMS,
  loadProviderQuotaConfig,
  type CompetitionSyncError,
  type Sport,
  type adminCompetitionCatalogQuerySchema,
  type adminCompetitionPatchSchema,
  type adminCompetitionTrackSchema,
  type adminCompetitionsQuerySchema,
  type adminProviderUsageQuerySchema,
} from '@kiskis/shared';
import type { z } from 'zod';
import type { Deps } from '../../deps';
import { iso, isUniqueViolation, type ServiceDeps } from '../common';
import { notFound, paginate, writeAudit } from './common';

type ListQuery = z.infer<typeof adminCompetitionsQuerySchema>;
type CatalogQuery = z.infer<typeof adminCompetitionCatalogQuerySchema>;
type TrackBody = z.infer<typeof adminCompetitionTrackSchema>;
type PatchBody = z.infer<typeof adminCompetitionPatchSchema>;
type UsageQuery = z.infer<typeof adminProviderUsageQuerySchema>;

/** Провайдер не зарегистрирован (production без `API_SPORTS_KEY`) — как выключенная функция (404). */
function requireProvider(deps: Deps): SportsProvider {
  const p = deps.getProvider();
  if (!p) throw new ApiError('NOT_FOUND', 'Sports provider is not configured');
  return p;
}

/** Счётчики матчей соревнований: кроме `CANCELLED`; `past` — `startsAt < now`, `upcoming` — `startsAt >= now`. */
async function countsFor(db: ServiceDeps['db'], ids: string[], now: Date) {
  const out = new Map<string, { past: number; upcoming: number }>();
  for (const id of ids) out.set(id, { past: 0, upcoming: 0 });
  if (ids.length === 0) return out;
  const rows = await db.match.groupBy({
    by: ['competitionId'],
    where: { competitionId: { in: ids }, status: { not: 'CANCELLED' }, startsAt: { lt: now } },
    _count: { _all: true },
  });
  for (const r of rows) if (r.competitionId) out.get(r.competitionId)!.past = r._count._all;
  const up = await db.match.groupBy({
    by: ['competitionId'],
    where: { competitionId: { in: ids }, status: { not: 'CANCELLED' }, startsAt: { gte: now } },
    _count: { _all: true },
  });
  for (const r of up) if (r.competitionId) out.get(r.competitionId)!.upcoming = r._count._all;
  return out;
}

export function competitionDto(c: Competition, counts: { past: number; upcoming: number }) {
  return {
    id: c.id,
    provider: c.provider,
    externalId: c.externalId,
    sport: c.sport,
    type: c.type,
    name: c.name,
    country: c.country,
    logoUrl: c.logoUrl,
    currentSeason: c.currentSeason,
    isTracked: c.isTracked,
    lastSyncedAt: c.lastSyncedAt ? iso(c.lastSyncedAt) : null,
    lastSyncError: (c.lastSyncError as CompetitionSyncError | null) ?? null,
    counts,
  };
}

async function competitionById(deps: ServiceDeps, id: string) {
  const c = await deps.db.competition.findUnique({ where: { id } });
  if (!c) throw notFound('Competition');
  const counts = await countsFor(deps.db, [id], deps.clock.now());
  return competitionDto(c, counts.get(id)!);
}

/** Список соревнований из БД; провайдера не вызывает. */
export async function listCompetitions(deps: ServiceDeps, q: ListQuery) {
  const where: Prisma.CompetitionWhereInput = {
    ...(q.sport ? { sport: q.sport } : {}),
    ...(q.type ? { type: q.type } : {}),
    ...(q.tracked ? { isTracked: q.tracked === 'true' } : {}),
    ...(q.q
      ? {
          OR: [
            { name: { contains: q.q, mode: 'insensitive' } },
            { country: { contains: q.q, mode: 'insensitive' } },
          ],
        }
      : {}),
  };
  const page = await paginate(q, (args) =>
    deps.db.competition.findMany({
      ...args,
      where,
      orderBy: [{ isTracked: 'desc' }, { sport: 'asc' }, { name: 'asc' }, { id: 'asc' }],
    }),
  );
  const counts = await countsFor(
    deps.db,
    page.items.map((c) => c.id),
    deps.clock.now(),
  );
  return {
    items: page.items.map((c) => competitionDto(c, counts.get(c.id)!)),
    nextCursor: page.nextCursor,
  };
}

/** Каталог провайдера: 1 запрос, в БД ничего не пишет; `competitionId`/`isTracked` — из БД. */
export async function searchCatalog(deps: Deps, q: CatalogQuery) {
  const provider = requireProvider(deps);
  const found = await provider.searchCompetitions({
    sport: q.sport,
    country: q.country,
    name: q.name,
    type: q.type,
  });
  const truncated = found.length > CATALOG_MAX_ITEMS;
  const items = found.slice(0, CATALOG_MAX_ITEMS);
  const known = items.length
    ? await deps.db.competition.findMany({
        where: {
          provider: provider.providerName(q.sport),
          externalId: { in: items.map((c) => c.externalId) },
        },
        select: { id: true, externalId: true, isTracked: true },
      })
    : [];
  const byExt = new Map(known.map((k) => [k.externalId, k]));
  return {
    items: items.map((c: ProviderCompetition) => ({
      provider: c.provider,
      externalId: c.externalId,
      sport: c.sport,
      type: c.type,
      name: c.name,
      country: c.country,
      logoUrl: c.logoUrl,
      currentSeason: c.currentSeason,
      competitionId: byExt.get(c.externalId)?.id ?? null,
      isTracked: byExt.get(c.externalId)?.isTracked ?? false,
    })),
    truncated,
  };
}

/** «Отслеживать»: строки нет — запрос к провайдеру и создание; строка есть — флаг без запроса. Матчи не импортирует. */
export async function trackCompetition(deps: Deps, actorId: string, body: TrackBody) {
  const provider = requireProvider(deps);
  const providerName = provider.providerName(body.sport);
  const key = { provider_externalId: { provider: providerName, externalId: body.externalId } };
  const existing = await deps.db.competition.findUnique({ where: key });

  if (existing) {
    if (!existing.isTracked) {
      await deps.db.$transaction(async (tx) => {
        await tx.competition.update({ where: { id: existing.id }, data: { isTracked: true } });
        await writeAudit(tx, deps.clock, {
          actorId,
          action: 'COMPETITION_TRACK',
          entityType: 'Competition',
          entityId: existing.id,
          meta: { created: false },
        });
      });
    }
    return competitionById(deps, existing.id);
  }

  const remote = await provider.getCompetition(body.sport, body.externalId);
  if (!remote) throw new ApiError('NOT_FOUND', 'Competition is unknown to the provider');
  try {
    const id = await deps.db.$transaction(async (tx) => {
      const c = await tx.competition.create({
        data: {
          provider: providerName,
          externalId: remote.externalId,
          sport: remote.sport,
          type: remote.type,
          name: remote.name,
          country: remote.country,
          logoUrl: remote.logoUrl,
          currentSeason: remote.currentSeason,
          isTracked: true,
        },
      });
      await writeAudit(tx, deps.clock, {
        actorId,
        action: 'COMPETITION_TRACK',
        entityType: 'Competition',
        entityId: c.id,
        meta: { created: true },
      });
      return c.id;
    });
    return competitionById(deps, id);
  } catch (e) {
    // Параллельный track успел создать строку — результат тот же.
    if (!isUniqueViolation(e)) throw e;
    const c = await deps.db.competition.findUniqueOrThrow({ where: key });
    return competitionById(deps, c.id);
  }
}

export async function untrackCompetition(deps: ServiceDeps, actorId: string, id: string) {
  await deps.db.$transaction(async (tx) => {
    const c = await tx.competition.findUnique({ where: { id } });
    if (!c) throw notFound('Competition');
    if (!c.isTracked) return;
    await tx.competition.update({ where: { id }, data: { isTracked: false } });
    await writeAudit(tx, deps.clock, {
      actorId,
      action: 'COMPETITION_UNTRACK',
      entityType: 'Competition',
      entityId: id,
    });
  });
  return competitionById(deps, id);
}

export async function patchCompetition(
  deps: ServiceDeps,
  actorId: string,
  id: string,
  body: PatchBody,
) {
  await deps.db.$transaction(async (tx) => {
    const c = await tx.competition.findUnique({ where: { id } });
    if (!c) throw notFound('Competition');
    if (c.currentSeason === body.currentSeason) return;
    await tx.competition.update({ where: { id }, data: { currentSeason: body.currentSeason } });
    await writeAudit(tx, deps.clock, {
      actorId,
      action: 'COMPETITION_UPDATE',
      entityType: 'Competition',
      entityId: id,
      meta: { changes: { currentSeason: { from: c.currentSeason, to: body.currentSeason } } },
    });
  });
  return competitionById(deps, id);
}

/**
 * «Синхронизировать сейчас» — тот же код, что ежедневный импорт воркера (`syncCompetition`, триггер
 * `COMPETITION_SYNC`). Работает и для не отслеживаемого соревнования. Журнал — после применения фикстур,
 * отдельной транзакцией, только если `created + updated > 0`.
 */
export async function syncCompetitionNow(deps: Deps, actorId: string, id: string) {
  const provider = requireProvider(deps);
  const c = await deps.db.competition.findUnique({ where: { id } });
  if (!c) throw notFound('Competition');
  if (c.provider !== provider.providerName(c.sport as Sport))
    throw new ApiError('NOT_FOUND', 'Competition belongs to another provider');
  const res = await syncCompetition(deps.db, provider, deps.clock, c, {
    trigger: 'COMPETITION_SYNC',
  });
  if (res.created + res.updated > 0) {
    await deps.db.$transaction((tx) =>
      writeAudit(tx, deps.clock, {
        actorId,
        action: 'COMPETITION_SYNC',
        entityType: 'Competition',
        entityId: id,
        meta: { matchIds: res.matchIds, created: res.created, updated: res.updated },
      }),
    );
  }
  return {
    created: res.created,
    updated: res.updated,
    skippedOverridden: res.skippedOverridden,
    skippedLocked: res.skippedLocked,
    matchIds: res.matchIds,
    competition: await competitionById(deps, id),
  };
}

/** Расход квоты по именам провайдера активной реализации (`api-sports:*` или `fake`). */
export async function providerUsage(deps: Deps, q: UsageQuery) {
  const provider = requireProvider(deps);
  const names = [
    ...new Set((['FOOTBALL', 'BASKETBALL'] as const).map((s) => provider.providerName(s))),
  ];
  const cfg = deps.quotaConfig ?? loadProviderQuotaConfig();
  return { items: await getProviderUsage(deps.db, deps.clock, names, q.days, cfg) };
}
