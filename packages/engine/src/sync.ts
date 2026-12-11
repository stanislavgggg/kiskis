import { Prisma } from '@kiskis/db';
import { resolveMatchState, type Clock, type Sport } from '@kiskis/shared';
import type { FixtureQuery, ProviderFixture, SportsProvider } from './providers/types';
import { lockTournament, type Db, type Tx } from './tx';

export interface SyncResult {
  created: number;
  updated: number;
  /** Матчи с `overriddenAt` — ручное решение приоритетно. */
  skippedOverridden: number;
  /** Матчи SETTLED-раундов и матчи, ранее отменённые синком. */
  skippedLocked: number;
  /** Id всех матчей, соответствующих фикстурам (созданных, обновлённых и без изменений). */
  matchIds: string[];
}

export const emptySyncResult = (): SyncResult => ({
  created: 0,
  updated: 0,
  skippedOverridden: 0,
  skippedLocked: 0,
  matchIds: [],
});

type FixtureOutcome =
  | {
      kind: 'created' | 'updated' | 'unchanged' | 'skippedOverridden' | 'skippedLocked';
      id: string;
    }
  | { kind: 'ignored' };

const sameDate = (a: Date | null, b: Date | null) =>
  (a?.getTime() ?? null) === (b?.getTime() ?? null);

/** Применяет один снимок провайдера. Идемпотентно: повтор того же снимка → `unchanged`. */
async function applyFixture(tx: Tx, f: ProviderFixture, create: boolean): Promise<FixtureOutcome> {
  const key = { provider_externalId: { provider: f.provider, externalId: f.externalId } };
  const head = await tx.match.findUnique({
    where: key,
    select: { round: { select: { tournamentId: true } } },
  });
  // Сериализуем с расчётом/закрытием раунда этого турнира.
  if (head?.round) await lockTournament(tx, head.round.tournamentId);

  const m = await tx.match.findUnique({
    where: key,
    include: { round: { select: { id: true, status: true, lockAt: true } } },
  });

  if (!m) {
    if (!create || !f.startsAt) return { kind: 'ignored' };
    const state = resolveMatchState(
      f.sport,
      { ...f },
      { startsAt: f.startsAt, originalStartsAt: null },
    );
    if (!state) return { kind: 'ignored' };
    const row = await tx.match.create({
      data: {
        source: 'API',
        provider: f.provider,
        externalId: f.externalId,
        sport: f.sport,
        league: f.league,
        home: f.home,
        away: f.away,
        homeLogoUrl: f.homeLogoUrl ?? null,
        awayLogoUrl: f.awayLogoUrl ?? null,
        startsAt: state.startsAt,
        originalStartsAt: state.originalStartsAt,
        status: state.status,
        winner: state.winner,
        homeScore: state.homeScore,
        awayScore: state.awayScore,
      },
      select: { id: true },
    });
    return { kind: 'created', id: row.id };
  }

  if (m.overriddenAt !== null) return { kind: 'skippedOverridden', id: m.id };
  if (m.status === 'CANCELLED' || m.round?.status === 'SETTLED')
    return { kind: 'skippedLocked', id: m.id };

  const state = resolveMatchState(
    m.sport as Sport,
    { ...f },
    { startsAt: m.startsAt, originalStartsAt: m.originalStartsAt },
  );
  if (!state) return { kind: 'unchanged', id: m.id };

  const data: Prisma.MatchUpdateInput = {};
  if (state.status !== m.status) data.status = state.status;
  if (state.winner !== m.winner) data.winner = state.winner;
  if (state.homeScore !== m.homeScore) data.homeScore = state.homeScore;
  if (state.awayScore !== m.awayScore) data.awayScore = state.awayScore;
  if (!sameDate(state.startsAt, m.startsAt)) data.startsAt = state.startsAt;
  if (!sameDate(state.originalStartsAt, m.originalStartsAt))
    data.originalStartsAt = state.originalStartsAt;
  if (f.league !== m.league) data.league = f.league;
  if (f.home !== m.home) data.home = f.home;
  if (f.away !== m.away) data.away = f.away;
  if (f.homeLogoUrl != null && f.homeLogoUrl !== m.homeLogoUrl) data.homeLogoUrl = f.homeLogoUrl;
  if (f.awayLogoUrl != null && f.awayLogoUrl !== m.awayLogoUrl) data.awayLogoUrl = f.awayLogoUrl;
  if (Object.keys(data).length === 0) return { kind: 'unchanged', id: m.id };

  await tx.match.update({ where: { id: m.id }, data });

  if (m.round) {
    let flag = false;
    if (state.status === 'CANCELLED') {
      const active = await tx.match.count({
        where: { roundId: m.round.id, status: { not: 'CANCELLED' } },
      });
      flag = active === 0;
    }
    // Перенос на время раньше закрытия приёма (SPEC §9 п.8) — нужно решение админа.
    if (state.postponed && state.startsAt.getTime() < m.round.lockAt.getTime()) flag = true;
    if (flag)
      await tx.round.update({ where: { id: m.round.id }, data: { needsAdminDecision: true } });
  }
  return { kind: 'updated', id: m.id };
}

/**
 * Синк списка снимков провайдера (идемпотентен по `provider + externalId`).
 * Не трогает матчи с `overriddenAt`, матчи SETTLED-раундов и ранее отменённые синком;
 * `overriddenBy`/`overriddenAt` не ставит. `create = false` — только обновление известных матчей.
 */
export async function syncFixtures(
  db: Db,
  fixtures: readonly ProviderFixture[],
  opts: { create: boolean },
): Promise<SyncResult> {
  const res = emptySyncResult();
  for (const f of fixtures) {
    let out: FixtureOutcome;
    try {
      out = await db.$transaction((tx) => applyFixture(tx, f, opts.create));
    } catch (e) {
      // Параллельный синк успел создать тот же матч (unique provider+externalId) — не ошибка.
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') continue;
      throw e;
    }
    if (out.kind === 'ignored') continue;
    res.matchIds.push(out.id);
    if (out.kind === 'created') res.created++;
    else if (out.kind === 'updated') res.updated++;
    else if (out.kind === 'skippedOverridden') res.skippedOverridden++;
    else if (out.kind === 'skippedLocked') res.skippedLocked++;
  }
  return res;
}

/** Импорт окна матчей (админка / симулятор): создаёт недостающие, обновляет известные. */
export async function importFixtures(
  db: Db,
  provider: SportsProvider,
  query: FixtureQuery,
): Promise<SyncResult> {
  const fixtures = await provider.fetchFixtures(query);
  return syncFixtures(db, fixtures, { create: true });
}

const TRACK_PAST_MS = 14 * 24 * 3_600_000;
const TRACK_FUTURE_MS = 7 * 24 * 3_600_000;

/**
 * Обновляет известные матчи провайдера (SCHEDULED/LIVE вокруг `now`, не из SETTLED-раундов).
 * Новые матчи не создаёт — импорт делает админ (иначе подтянулись бы все лиги мира).
 */
export async function syncTrackedMatches(
  db: Db,
  provider: SportsProvider,
  clock: Clock,
): Promise<SyncResult> {
  const now = clock.now();
  const rows = await db.match.findMany({
    where: {
      provider: { not: null },
      externalId: { not: null },
      status: { in: ['SCHEDULED', 'LIVE'] },
      overriddenAt: null,
      startsAt: {
        gte: new Date(now.getTime() - TRACK_PAST_MS),
        lte: new Date(now.getTime() + TRACK_FUTURE_MS),
      },
      OR: [{ roundId: null }, { round: { status: { not: 'SETTLED' } } }],
    },
    select: { sport: true, provider: true, externalId: true },
  });
  const bySport = new Map<Sport, string[]>();
  for (const r of rows) {
    const sport = r.sport as Sport;
    if (r.provider !== provider.providerName(sport)) continue; // чужой провайдер (напр. fake ↔ api-sports)
    const arr = bySport.get(sport) ?? [];
    arr.push(r.externalId!);
    bySport.set(sport, arr);
  }
  const total = emptySyncResult();
  for (const [sport, ids] of bySport) {
    const fixtures = await provider.fetchByExternalIds(sport, ids);
    const r = await syncFixtures(db, fixtures, { create: false });
    total.updated += r.updated;
    total.skippedOverridden += r.skippedOverridden;
    total.skippedLocked += r.skippedLocked;
    total.matchIds.push(...r.matchIds);
  }
  return total;
}

/**
 * Одна итерация воркера синка. На fake-провайдере (`createFromWindow`) дополнительно импортирует
 * фикстуры из окна `[now − 1 д, now + 14 д]` — так симулятор создаёт матчи, заведённые в Redis.
 */
export async function runSyncIteration(
  db: Db,
  provider: SportsProvider,
  clock: Clock,
  opts: { createFromWindow?: boolean } = {},
): Promise<SyncResult> {
  const total = await syncTrackedMatches(db, provider, clock);
  if (opts.createFromWindow) {
    const now = clock.now();
    for (const sport of ['FOOTBALL', 'BASKETBALL'] as const) {
      const r = await importFixtures(db, provider, {
        sport,
        from: new Date(now.getTime() - 86_400_000),
        to: new Date(now.getTime() + 14 * 86_400_000),
      });
      total.created += r.created;
      total.updated += r.updated;
      total.skippedOverridden += r.skippedOverridden;
      total.skippedLocked += r.skippedLocked;
      total.matchIds.push(...r.matchIds);
    }
  }
  total.matchIds = [...new Set(total.matchIds)];
  return total;
}
