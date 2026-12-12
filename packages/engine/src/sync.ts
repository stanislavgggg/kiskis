import { Prisma } from '@kiskis/db';
import {
  MATCH_SYNC_FIELDS,
  resolveMatchState,
  winnerFromScore,
  type Clock,
  type MatchSyncChanges,
  type Sport,
  type SyncTriggerName,
} from '@kiskis/shared';
import type { FixtureQuery, ProviderFixture, SportsProvider } from './providers/types';
import { QuotaExhaustedError, type QuotaPriority } from './quota';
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
  /** Итерация прервана/пропущена: квота провайдера исчерпана (GGG-117). */
  quotaExhausted?: boolean;
}

export const emptySyncResult = (): SyncResult => ({
  created: 0,
  updated: 0,
  skippedOverridden: 0,
  skippedLocked: 0,
  matchIds: [],
});

export interface ApplyOptions {
  /** Создавать матчи, которых ещё нет (импорт) или только обновлять известные (синк). */
  create: boolean;
  trigger: SyncTriggerName;
  now: Date;
  /**
   * Resync с явным снятием override (API_CONTRACT «Resync»): матч, ранее отменённый синком,
   * не блокируется. SETTLED-раунд блокирует всегда.
   */
  unlockCancelled?: boolean;
}

export type FixtureOutcome =
  | {
      kind: 'created' | 'updated' | 'unchanged' | 'skippedOverridden' | 'skippedLocked';
      id: string;
      /** Изменения полей матча (`updated` / `created`), как в `MatchSyncLog.changes`. */
      changes: MatchSyncChanges;
    }
  | { kind: 'ignored' };

const sameDate = (a: Date | null, b: Date | null) =>
  (a?.getTime() ?? null) === (b?.getTime() ?? null);

const sameVal = (a: unknown, b: unknown) =>
  a instanceof Date || b instanceof Date
    ? sameDate((a as Date | null) ?? null, (b as Date | null) ?? null)
    : a === b;

const jsonVal = (v: unknown) => (v instanceof Date ? v.toISOString() : (v ?? null));

type SyncField = (typeof MATCH_SYNC_FIELDS)[number];

/** Снимок провайдера (API_CONTRACT §8): влияет только на очередь «Требует внимания». */
function snapshotOf(f: ProviderFixture) {
  const winner =
    f.winner ??
    (f.status === 'FINISHED' ? winnerFromScore(f.sport, f.homeScore, f.awayScore) : null);
  return {
    providerStatus: f.status,
    providerStartsAt: f.startsAt,
    providerWinner: winner,
    providerHomeScore: f.homeScore ?? null,
    providerAwayScore: f.awayScore ?? null,
  };
}

/**
 * Применяет один снимок провайдера внутри транзакции вызывающего (общий код синка, импорта, ежедневного
 * импорта, sync соревнования, resync и симулятора). Идемпотентно: повтор того же снимка → `unchanged`, без записей.
 * Вызывающий отвечает за `lockTournament` (см. `applyFixture`).
 */
export async function applyFixtureTx(
  tx: Tx,
  f: ProviderFixture,
  opts: ApplyOptions,
): Promise<FixtureOutcome> {
  const key = { provider_externalId: { provider: f.provider, externalId: f.externalId } };
  const m = await tx.match.findUnique({
    where: key,
    include: { round: { select: { id: true, status: true, lockAt: true } } },
  });

  const competitionId = f.competitionExternalId
    ? ((
        await tx.competition.findUnique({
          where: {
            provider_externalId: { provider: f.provider, externalId: f.competitionExternalId },
          },
          select: { id: true },
        })
      )?.id ?? null)
    : null;
  const snap = snapshotOf(f);

  if (!m) {
    if (!opts.create || !f.startsAt) return { kind: 'ignored' };
    const state = resolveMatchState(
      f.sport,
      { ...f },
      { startsAt: f.startsAt, originalStartsAt: null },
    );
    if (!state) return { kind: 'ignored' };
    const values: Record<SyncField, unknown> = {
      status: state.status,
      winner: state.winner,
      homeScore: state.homeScore,
      awayScore: state.awayScore,
      startsAt: state.startsAt,
      originalStartsAt: state.originalStartsAt,
      league: f.league,
      home: f.home,
      away: f.away,
      homeLogoUrl: f.homeLogoUrl ?? null,
      awayLogoUrl: f.awayLogoUrl ?? null,
      competitionId,
      season: f.season ?? null,
      stage: f.stage ?? null,
      venue: f.venue ?? null,
    };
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
        competitionId,
        season: f.season ?? null,
        stage: f.stage ?? null,
        venue: f.venue ?? null,
        ...snap,
        providerSyncedAt: opts.now,
      },
      select: { id: true },
    });
    const changes: MatchSyncChanges = {};
    for (const k of MATCH_SYNC_FIELDS)
      if (values[k] !== null) changes[k] = { from: null, to: jsonVal(values[k]) };
    await tx.matchSyncLog.create({
      data: {
        matchId: row.id,
        kind: 'CREATED',
        trigger: opts.trigger,
        changes: changes as Prisma.InputJsonValue,
        createdAt: opts.now,
      },
    });
    return { kind: 'created', id: row.id, changes };
  }

  // Метаданные соревнования и снимок провайдера пишутся всегда, в т.ч. у пропускаемых матчей.
  const meta: Prisma.MatchUncheckedUpdateInput = {};
  if (competitionId !== null && competitionId !== m.competitionId)
    meta.competitionId = competitionId;
  if (f.season != null && f.season !== m.season) meta.season = f.season;
  if (f.stage != null && f.stage !== m.stage) meta.stage = f.stage;
  if (f.venue != null && f.venue !== m.venue) meta.venue = f.venue;

  const snapChanged =
    snap.providerStatus !== m.providerStatus ||
    !sameDate(snap.providerStartsAt, m.providerStartsAt) ||
    snap.providerWinner !== m.providerWinner ||
    snap.providerHomeScore !== m.providerHomeScore ||
    snap.providerAwayScore !== m.providerAwayScore;
  const snapData: Prisma.MatchUncheckedUpdateInput = snapChanged
    ? { ...snap, providerSyncedAt: opts.now }
    : {};

  const skipped: 'skippedOverridden' | 'skippedLocked' | null =
    m.overriddenAt !== null
      ? 'skippedOverridden'
      : m.round?.status === 'SETTLED' || (m.status === 'CANCELLED' && !opts.unlockCancelled)
        ? 'skippedLocked'
        : null;
  if (skipped) {
    const data = { ...meta, ...snapData };
    if (Object.keys(data).length > 0) await tx.match.update({ where: { id: m.id }, data });
    return { kind: skipped, id: m.id, changes: {} };
  }

  const state = resolveMatchState(
    m.sport as Sport,
    { ...f },
    { startsAt: m.startsAt, originalStartsAt: m.originalStartsAt },
  );
  if (!state) {
    const data = { ...meta, ...snapData };
    if (Object.keys(data).length > 0) await tx.match.update({ where: { id: m.id }, data });
    return { kind: 'unchanged', id: m.id, changes: {} };
  }

  const data: Prisma.MatchUncheckedUpdateInput = { ...meta };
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

  if (Object.keys(data).length === 0) {
    if (snapChanged) await tx.match.update({ where: { id: m.id }, data: snapData });
    return { kind: 'unchanged', id: m.id, changes: {} };
  }

  const changes: MatchSyncChanges = {};
  const current = m as unknown as Record<SyncField, unknown>;
  for (const k of MATCH_SYNC_FIELDS) {
    const to = (data as Record<string, unknown>)[k];
    if (to !== undefined && !sameVal(current[k], to))
      changes[k] = { from: jsonVal(current[k]), to: jsonVal(to) };
  }

  await tx.match.update({ where: { id: m.id }, data: { ...data, ...snapData } });
  await tx.matchSyncLog.create({
    data: {
      matchId: m.id,
      kind: 'UPDATED',
      trigger: opts.trigger,
      changes: changes as Prisma.InputJsonValue,
      createdAt: opts.now,
    },
  });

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
  return { kind: 'updated', id: m.id, changes };
}

/** Берёт блокировку турнира матча (сериализация с расчётом/закрытием раунда) и применяет снимок. */
async function applyFixture(
  tx: Tx,
  f: ProviderFixture,
  opts: ApplyOptions,
): Promise<FixtureOutcome> {
  const head = await tx.match.findUnique({
    where: { provider_externalId: { provider: f.provider, externalId: f.externalId } },
    select: { round: { select: { tournamentId: true } } },
  });
  // Сериализуем с расчётом/закрытием раунда этого турнира.
  if (head?.round) await lockTournament(tx, head.round.tournamentId);
  return applyFixtureTx(tx, f, opts);
}

export interface SyncOptions {
  /** `false` — только обновление известных матчей. */
  create: boolean;
  trigger: SyncTriggerName;
  clock: Clock;
}

/**
 * Синк списка снимков провайдера (идемпотентен по `provider + externalId`).
 * Не трогает игровые поля матчей с `overriddenAt`, матчей SETTLED-раундов и ранее отменённых синком;
 * `overriddenBy`/`overriddenAt` не ставит. Снимок провайдера обновляется у всех матчей.
 */
export async function syncFixtures(
  db: Db,
  fixtures: readonly ProviderFixture[],
  opts: SyncOptions,
): Promise<SyncResult> {
  const res = emptySyncResult();
  for (const f of fixtures) {
    let out: FixtureOutcome;
    try {
      out = await db.$transaction((tx) =>
        applyFixture(tx, f, { create: opts.create, trigger: opts.trigger, now: opts.clock.now() }),
      );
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
  ctx: { clock: Clock; trigger: SyncTriggerName; priority?: QuotaPriority },
): Promise<SyncResult> {
  const fixtures = await provider.fetchFixtures(query, { priority: ctx.priority });
  return syncFixtures(db, fixtures, { create: true, trigger: ctx.trigger, clock: ctx.clock });
}

const TRACK_PAST_MS = 14 * 24 * 3_600_000;
const TRACK_FUTURE_MS = 7 * 24 * 3_600_000;

function addResult(total: SyncResult, r: SyncResult): void {
  total.created += r.created;
  total.updated += r.updated;
  total.skippedOverridden += r.skippedOverridden;
  total.skippedLocked += r.skippedLocked;
  total.matchIds.push(...r.matchIds);
}

/**
 * Обновляет известные матчи провайдера (SCHEDULED/LIVE вокруг `now`, не из SETTLED-раундов) и снимок провайдера
 * у матчей с override (игровые поля таких матчей синк не меняет).
 * Новые матчи не создаёт — их приносят импорт админа и ежедневный импорт tracked-соревнований.
 * Запросы идут с приоритетом `live` (резерв квоты отдан этому синку).
 */
export async function syncTrackedMatches(
  db: Db,
  provider: SportsProvider,
  clock: Clock,
  trigger: SyncTriggerName = 'LIVE_SYNC',
): Promise<SyncResult> {
  return (await syncTrackedInternal(db, provider, clock, trigger, new Set())).result;
}

/** `handled` пополняется ключами `provider:externalId` уже опрошенных матчей (чтобы не применять фикстуру дважды). */
async function syncTrackedInternal(
  db: Db,
  provider: SportsProvider,
  clock: Clock,
  trigger: SyncTriggerName,
  handled: Set<string>,
): Promise<{ result: SyncResult }> {
  const now = clock.now();
  const rows = await db.match.findMany({
    where: {
      provider: { not: null },
      externalId: { not: null },
      startsAt: {
        gte: new Date(now.getTime() - TRACK_PAST_MS),
        lte: new Date(now.getTime() + TRACK_FUTURE_MS),
      },
      OR: [
        // Активные матчи (не из SETTLED-раундов) — их синк выравнивает по провайдеру.
        {
          status: { in: ['SCHEDULED', 'LIVE'] },
          OR: [{ roundId: null }, { round: { status: { not: 'SETTLED' } } }],
        },
        // Матчи с override: игровые поля не меняются, но снимок провайдера обновляется — для очереди «Требует внимания».
        { overriddenAt: { not: null } },
      ],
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
    const fixtures = await provider.fetchByExternalIds(sport, ids, { priority: 'live' });
    for (const f of fixtures) handled.add(`${f.provider}:${f.externalId}`);
    addResult(total, await syncFixtures(db, fixtures, { create: false, trigger, clock }));
  }
  return { result: total };
}

/**
 * Одна итерация воркера синка (приоритет квоты `live`). На fake-провайдере (`createFromWindow`)
 * дополнительно импортирует фикстуры без соревнования из окна `[now − 1 д, now + 14 д]` — так симулятор
 * создаёт матчи, заведённые в Redis (фикстуры соревнований приходят только импортом соревнований).
 * Исчерпание квоты прерывает итерацию: `quotaExhausted = true`, уже применённое остаётся.
 */
export async function runSyncIteration(
  db: Db,
  provider: SportsProvider,
  clock: Clock,
  opts: { createFromWindow?: boolean; trigger?: SyncTriggerName } = {},
): Promise<SyncResult> {
  const trigger = opts.trigger ?? 'LIVE_SYNC';
  const total = emptySyncResult();
  const handled = new Set<string>();
  try {
    addResult(total, (await syncTrackedInternal(db, provider, clock, trigger, handled)).result);
    if (opts.createFromWindow) {
      const now = clock.now();
      for (const sport of ['FOOTBALL', 'BASKETBALL'] as const) {
        const fixtures = (
          await provider.fetchFixtures(
            {
              sport,
              from: new Date(now.getTime() - 86_400_000),
              to: new Date(now.getTime() + 14 * 86_400_000),
            },
            { priority: 'live' },
          )
        ).filter((f) => !f.competitionExternalId && !handled.has(`${f.provider}:${f.externalId}`));
        addResult(total, await syncFixtures(db, fixtures, { create: true, trigger, clock }));
      }
    }
  } catch (e) {
    if (!(e instanceof QuotaExhaustedError)) throw e;
    total.quotaExhausted = true;
  }
  total.matchIds = [...new Set(total.matchIds)];
  return total;
}
