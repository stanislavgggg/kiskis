import { randomUUID } from 'node:crypto';
import {
  EngineError,
  ProviderError,
  QuotaExhaustedError,
  applyFixtureTx,
  importFixtures,
  lockTournament,
  resettleRoundTx,
  settleRoundTx,
  type FixtureOutcome,
  type ProviderFixture,
  type SettleResult,
  type SportsProvider,
} from '@kiskis/engine';
import {
  ApiError,
  type ErrorCode,
  type Pick,
  type Sport,
  type adminMatchBulkSchema,
  type adminMatchCreateSchema,
  type adminMatchImportSchema,
  type adminMatchOverrideSchema,
  type adminMatchPatchSchema,
} from '@kiskis/shared';
import type { z } from 'zod';
import type { Deps } from '../../deps';
import { iso, type ServiceDeps, type Tx } from '../common';
import { diffFields, notFound, writeAudit } from './common';
import { matchItemById } from './matchView';

export { listMatches } from './matchCenter';

type CreateBody = z.infer<typeof adminMatchCreateSchema>;
type PatchBody = z.infer<typeof adminMatchPatchSchema>;
type ImportBody = z.infer<typeof adminMatchImportSchema>;
type OverrideBody = z.infer<typeof adminMatchOverrideSchema>;
type BulkBody = z.infer<typeof adminMatchBulkSchema>;

/** Соревнование для привязки матча: 404 `NOT_FOUND`, вид спорта должен совпадать (422 `SPORT_MISMATCH`). */
async function loadCompetition(tx: Tx, competitionId: string, sport: Sport) {
  const c = await tx.competition.findUnique({ where: { id: competitionId } });
  if (!c) throw notFound('Competition');
  if (c.sport !== sport)
    throw new ApiError('SPORT_MISMATCH', 'Competition sport differs from match sport');
  return c;
}

export async function createMatch(deps: ServiceDeps, actorId: string, body: CreateBody) {
  const id = await deps.db.$transaction(async (tx) => {
    const competition = body.competitionId
      ? await loadCompetition(tx, body.competitionId, body.sport)
      : null;
    const m = await tx.match.create({
      data: {
        source: 'MANUAL',
        sport: body.sport,
        league: body.league ?? competition!.name,
        home: body.home,
        away: body.away,
        startsAt: new Date(body.startsAt),
        homeLogoUrl: body.homeLogoUrl ?? null,
        awayLogoUrl: body.awayLogoUrl ?? null,
        competitionId: competition?.id ?? null,
        season: body.season ?? null,
        stage: body.stage ?? null,
        venue: body.venue ?? null,
      },
    });
    await writeAudit(tx, deps.clock, {
      actorId,
      action: 'MATCH_CREATE',
      entityType: 'Match',
      entityId: m.id,
      meta: { homeLogoUrl: m.homeLogoUrl, awayLogoUrl: m.awayLogoUrl },
    });
    return m.id;
  });
  return matchItemById(deps.db, id, deps.clock.now());
}

/**
 * Импорт из `SportsProvider`. Каждая фикстура применяется своей транзакцией (идемпотентно по
 * `provider + externalId`), поэтому одна запись аудита пишется после импорта; повтор без изменений записи не даёт.
 */
export async function importMatches(deps: Deps, actorId: string, body: ImportBody) {
  const from = new Date(body.from);
  const to = new Date(body.to);
  if (to < from) throw new ApiError('VALIDATION_ERROR', 'to must not be before from');
  const provider = deps.getProvider();
  if (!provider) throw new ApiError('NOT_FOUND', 'Sports provider is not configured');
  const res = await importFixtures(
    deps.db,
    provider,
    {
      sport: body.sport,
      league: body.league,
      from,
      to,
    },
    { clock: deps.clock, trigger: 'MATCH_IMPORT' },
  );
  if ((res.created > 0 || res.updated > 0) && res.matchIds.length > 0) {
    await deps.db.$transaction((tx) =>
      writeAudit(tx, deps.clock, {
        actorId,
        action: 'MATCH_IMPORT',
        entityType: 'Match',
        entityId: res.matchIds[0]!,
        meta: { matchIds: res.matchIds, created: res.created, updated: res.updated },
      }),
    );
  }
  return res;
}

/**
 * Правила переноса времени (API_CONTRACT «Перенести время», п.2–4) для матча `m`; `newStartsAt` уже отличается от текущего.
 * Возвращает поля, которые надо записать вместе с новым `startsAt`.
 */
function rescheduleChecks(
  m: {
    status: string;
    source: string;
    originalStartsAt: Date | null;
    startsAt: Date;
    round: { status: string; lockAt: Date; tournament: { status: string } } | null;
  },
  newStartsAt: Date,
  actorId: string,
  now: Date,
) {
  if (m.status !== 'SCHEDULED')
    throw new ApiError('MATCH_NOT_RESCHEDULABLE', 'Only SCHEDULED matches can be rescheduled');
  if (m.round && (m.round.status === 'SETTLED' || m.round.tournament.status === 'FINISHED'))
    throw new ApiError('ROUND_NOT_EDITABLE', 'Round is settled or tournament is finished');
  if (m.round && newStartsAt < m.round.lockAt)
    throw new ApiError('LOCK_AFTER_KICKOFF', 'Match starts before the round lockAt');
  const overridden = m.source === 'API';
  return {
    overridden,
    data: {
      startsAt: newStartsAt,
      ...(m.originalStartsAt === null ? { originalStartsAt: m.startsAt } : {}),
      // Перенос времени матча провайдера — ручное решение: синк дальше матч не меняет.
      ...(overridden ? { overriddenBy: actorId, overriddenAt: now } : {}),
    },
  };
}

const roundForChecks = {
  select: {
    id: true,
    status: true,
    lockAt: true,
    tournament: { select: { sport: true, status: true } },
  },
} as const;

export async function patchMatch(deps: ServiceDeps, actorId: string, id: string, body: PatchBody) {
  await deps.db.$transaction(async (tx) => {
    const head = await tx.match.findUnique({
      where: { id },
      select: { round: { select: { tournamentId: true } } },
    });
    if (!head) throw notFound('Match');
    if (head.round) await lockTournament(tx, head.round.tournamentId);
    const m = await tx.match.findUniqueOrThrow({
      where: { id },
      include: { round: roundForChecks },
    });

    const startsAt = body.startsAt ? new Date(body.startsAt) : undefined;
    const next = {
      sport: body.sport,
      league: body.league,
      home: body.home,
      away: body.away,
      startsAt,
      homeLogoUrl: body.homeLogoUrl,
      awayLogoUrl: body.awayLogoUrl,
      competitionId: body.competitionId,
      season: body.season,
      stage: body.stage,
      venue: body.venue,
    };
    const changes = diffFields(
      {
        sport: m.sport,
        league: m.league,
        home: m.home,
        away: m.away,
        startsAt: m.startsAt,
        homeLogoUrl: m.homeLogoUrl,
        awayLogoUrl: m.awayLogoUrl,
        competitionId: m.competitionId,
        season: m.season,
        stage: m.stage,
        venue: m.venue,
      },
      next,
    );
    if (Object.keys(changes).length === 0) return; // идемпотентный повтор

    // Привязка к соревнованию: существует и совпадает по виду спорта (в т.ч. при смене sport).
    const sport = (body.sport ?? m.sport) as Sport;
    const competitionId = body.competitionId === undefined ? m.competitionId : body.competitionId;
    if (competitionId && (changes.competitionId || changes.sport))
      await loadCompetition(tx, competitionId, sport);

    if (m.round && changes.sport) {
      if (m.round.status !== 'PENDING')
        throw new ApiError('ROUND_NOT_EDITABLE', 'Round is not PENDING');
      if (body.sport !== m.round.tournament.sport)
        throw new ApiError('SPORT_MISMATCH', 'Match sport differs from tournament sport');
    }
    const extra: Record<string, unknown> = {};
    if (changes.startsAt && startsAt)
      Object.assign(extra, rescheduleChecks(m, startsAt, actorId, deps.clock.now()).data);

    const updated = await tx.match.update({
      where: { id },
      data: {
        ...Object.fromEntries(
          Object.keys(changes).map((k) => [
            k,
            k === 'startsAt' ? startsAt : next[k as keyof typeof next],
          ]),
        ),
        ...extra,
      },
    });
    const logos: Record<string, string | null> = {};
    if (changes.homeLogoUrl) logos.homeLogoUrl = updated.homeLogoUrl;
    if (changes.awayLogoUrl) logos.awayLogoUrl = updated.awayLogoUrl;
    await writeAudit(tx, deps.clock, {
      actorId,
      action: 'MATCH_UPDATE',
      entityType: 'Match',
      entityId: id,
      meta: { changes, ...logos },
    });
  });
  return matchItemById(deps.db, id, deps.clock.now());
}

/** Перенос времени (одна транзакция). `target` — новое время или функция от текущего (массовый сдвиг). */
async function rescheduleTx(
  tx: Tx,
  deps: ServiceDeps,
  actorId: string,
  id: string,
  target: Date | ((old: Date) => Date),
  bulkId?: string,
): Promise<{ changed: boolean }> {
  const head = await tx.match.findUnique({
    where: { id },
    select: { round: { select: { tournamentId: true } } },
  });
  if (!head) throw notFound('Match');
  if (head.round) await lockTournament(tx, head.round.tournamentId);
  const m = await tx.match.findUniqueOrThrow({ where: { id }, include: { round: roundForChecks } });
  const newStartsAt = typeof target === 'function' ? target(m.startsAt) : target;
  if (m.status === 'SCHEDULED' && newStartsAt.getTime() === m.startsAt.getTime())
    return { changed: false };
  const now = deps.clock.now();
  const { overridden, data } = rescheduleChecks(m, newStartsAt, actorId, now);
  if (newStartsAt.getTime() === m.startsAt.getTime()) return { changed: false };
  await tx.match.update({ where: { id }, data });
  await writeAudit(tx, deps.clock, {
    actorId,
    action: 'MATCH_RESCHEDULE',
    entityType: 'Match',
    entityId: id,
    meta: {
      oldStartsAt: iso(m.startsAt),
      newStartsAt: iso(newStartsAt),
      overridden,
      ...(bulkId ? { bulkId } : {}),
    },
  });
  return { changed: true };
}

/** «Перенести время» (API_CONTRACT «Match Center»). Повтор того же времени — 200 без записи. */
export async function rescheduleMatch(
  deps: ServiceDeps,
  actorId: string,
  id: string,
  startsAt: string,
) {
  await deps.db.$transaction((tx) => rescheduleTx(tx, deps, actorId, id, new Date(startsAt)));
  return matchItemById(deps.db, id, deps.clock.now());
}

export type ResyncOutcome =
  'updated' | 'unchanged' | 'skippedOverridden' | 'skippedLocked' | 'missing';

const matchForResync = {
  include: { round: roundForChecks },
} as const;
type ResyncMatch = NonNullable<
  Awaited<ReturnType<Tx['match']['findUnique']>> & {
    round: { status: string; tournament: { status: string } } | null;
  }
>;

/** Проверки resync до обращения к провайдеру (п.1–2 контракта). Бросает ApiError. */
async function resyncPrecheck(
  deps: ServiceDeps,
  provider: SportsProvider | null,
  id: string,
  releaseOverride: boolean,
) {
  const m = await deps.db.match.findUnique({ where: { id }, ...matchForResync });
  if (!m) throw notFound('Match');
  if (!m.provider || !m.externalId)
    throw new ApiError('MATCH_NOT_FROM_PROVIDER', 'Match has no provider');
  if (!provider) throw new ApiError('NOT_FOUND', 'Sports provider is not configured');
  if (m.provider !== provider.providerName(m.sport as Sport))
    throw new ApiError('MATCH_NOT_FROM_PROVIDER', 'Match belongs to another provider');
  if (
    releaseOverride &&
    m.overriddenAt !== null &&
    m.round &&
    (m.round.status === 'SETTLED' || m.round.tournament.status === 'FINISHED')
  )
    throw new ApiError('ROUND_NOT_EDITABLE', 'Round is settled or tournament is finished');
  return m as unknown as ResyncMatch & { provider: string; externalId: string; sport: Sport };
}

/** Применение снимка (п.3–4): снятие override и запись `MATCH_RESYNC` — в одной транзакции с синком. */
async function resyncApply(
  deps: ServiceDeps,
  actorId: string,
  id: string,
  fixture: ProviderFixture | undefined,
  opts: { releaseOverride: boolean; bulkId?: string },
): Promise<{ outcome: ResyncOutcome; releasedOverride: boolean }> {
  if (!fixture) return { outcome: 'missing', releasedOverride: false };
  return deps.db.$transaction(
    async (tx) => {
      const head = await tx.match.findUnique({
        where: { id },
        select: { round: { select: { tournamentId: true } } },
      });
      if (!head) throw notFound('Match');
      if (head.round) await lockTournament(tx, head.round.tournamentId);
      const m = await tx.match.findUniqueOrThrow({
        where: { id },
        include: { round: roundForChecks },
      });
      const release = opts.releaseOverride && m.overriddenAt !== null;
      if (
        release &&
        m.round &&
        (m.round.status === 'SETTLED' || m.round.tournament.status === 'FINISHED')
      )
        throw new ApiError('ROUND_NOT_EDITABLE', 'Round is settled or tournament is finished');
      if (release)
        await tx.match.update({ where: { id }, data: { overriddenBy: null, overriddenAt: null } });
      const out: FixtureOutcome = await applyFixtureTx(tx, fixture, {
        create: false,
        trigger: 'MATCH_RESYNC',
        now: deps.clock.now(),
        unlockCancelled: release,
      });
      const outcome: ResyncOutcome =
        out.kind === 'updated' || out.kind === 'created'
          ? 'updated'
          : out.kind === 'ignored'
            ? 'missing'
            : out.kind;
      if (outcome === 'updated' || release) {
        const changes = out.kind === 'updated' ? out.changes : {};
        await writeAudit(tx, deps.clock, {
          actorId,
          action: 'MATCH_RESYNC',
          entityType: 'Match',
          entityId: id,
          meta: {
            ...(Object.keys(changes).length ? { changes } : {}),
            ...(release ? { releasedOverride: true } : {}),
            ...(opts.bulkId ? { bulkId: opts.bulkId } : {}),
          },
        });
      }
      return { outcome, releasedOverride: release };
    },
    { timeout: 30_000 },
  );
}

/** Resync одного матча с провайдера (API_CONTRACT «Resync с провайдера»). */
export async function resyncMatch(
  deps: Deps,
  actorId: string,
  id: string,
  body: { releaseOverride?: boolean },
) {
  const releaseOverride = body.releaseOverride === true;
  const provider = deps.getProvider();
  const m = await resyncPrecheck(deps, provider, id, releaseOverride);
  // Квота (429) и сбой (502) — до любых записей: матч не меняется.
  const fixtures = await provider!.fetchByExternalIds(m.sport, [m.externalId]);
  const fixture = fixtures.find((f) => f.provider === m.provider && f.externalId === m.externalId);
  const r = await resyncApply(deps, actorId, id, fixture, { releaseOverride });
  return { ...r, match: await matchItemById(deps.db, id, deps.clock.now()) };
}

interface BulkError {
  code: ErrorCode;
  message: string;
}

function toBulkError(e: unknown): BulkError {
  if (e instanceof ApiError || e instanceof EngineError)
    return { code: e.code, message: e.message };
  if (e instanceof QuotaExhaustedError)
    return { code: 'PROVIDER_QUOTA_EXHAUSTED', message: 'Provider quota exhausted' };
  if (e instanceof ProviderError)
    return { code: 'PROVIDER_ERROR', message: 'Sports provider request failed' };
  console.error('[bulk] unhandled error', e);
  return { code: 'INTERNAL_ERROR', message: 'Internal server error' };
}

type BulkResult =
  | { matchId: string; ok: true; outcome: 'changed' | 'unchanged' | ResyncOutcome }
  | { matchId: string; ok: false; error: BulkError };

const RESYNC_CHUNK = 20;

/**
 * Массовые действия (API_CONTRACT «Массовые действия»): каждый матч — независимо, своей транзакцией,
 * в порядке `matchIds`; частичный успех допустим. Аудит — по записи на каждый изменённый матч с `meta.bulkId`.
 */
export async function bulkMatches(deps: Deps, actorId: string, body: BulkBody) {
  const bulkId = randomUUID();
  const results = new Map<string, BulkResult>();
  const ok = (matchId: string, outcome: 'changed' | 'unchanged' | ResyncOutcome) =>
    results.set(matchId, { matchId, ok: true, outcome });
  const fail = (matchId: string, e: unknown) =>
    results.set(matchId, { matchId, ok: false, error: toBulkError(e) });

  if (body.action === 'cancel') {
    for (const id of body.matchIds) {
      try {
        const r = await deps.db.$transaction((tx) => cancelTx(tx, deps, actorId, id, { bulkId }), {
          timeout: 30_000,
        });
        ok(id, r.changed ? 'changed' : 'unchanged');
      } catch (e) {
        fail(id, e);
      }
    }
  } else if (body.action === 'reschedule') {
    const target: Date | ((old: Date) => Date) =
      body.startsAt !== undefined
        ? new Date(body.startsAt)
        : (old) => new Date(old.getTime() + body.shiftMinutes! * 60_000);
    for (const id of body.matchIds) {
      try {
        const r = await deps.db.$transaction((tx) =>
          rescheduleTx(tx, deps, actorId, id, target, bulkId),
        );
        ok(id, r.changed ? 'changed' : 'unchanged');
      } catch (e) {
        fail(id, e);
      }
    }
  } else {
    const releaseOverride = body.releaseOverride === true;
    const provider = deps.getProvider();
    const bySport = new Map<Sport, { id: string; provider: string; externalId: string }[]>();
    for (const id of body.matchIds) {
      try {
        const m = await resyncPrecheck(deps, provider, id, releaseOverride);
        const arr = bySport.get(m.sport) ?? [];
        arr.push({ id, provider: m.provider, externalId: m.externalId });
        bySport.set(m.sport, arr);
      } catch (e) {
        fail(id, e);
      }
    }
    let quotaOut = false;
    for (const [sport, items] of bySport) {
      for (let i = 0; i < items.length; i += RESYNC_CHUNK) {
        const chunk = items.slice(i, i + RESYNC_CHUNK);
        let fixtures: ProviderFixture[] = [];
        let err: unknown = null;
        if (quotaOut) err = new QuotaExhaustedError(chunk[0]!.provider);
        else {
          try {
            fixtures = await provider!.fetchByExternalIds(
              sport,
              chunk.map((c) => c.externalId),
            );
          } catch (e) {
            err = e;
            if (e instanceof QuotaExhaustedError) quotaOut = true;
            else if (!(e instanceof ProviderError)) throw e;
          }
        }
        for (const c of chunk) {
          if (err) {
            fail(c.id, err);
            continue;
          }
          const fixture = fixtures.find(
            (f) => f.provider === c.provider && f.externalId === c.externalId,
          );
          try {
            const r = await resyncApply(deps, actorId, c.id, fixture, { releaseOverride, bulkId });
            ok(c.id, r.outcome);
          } catch (e) {
            fail(c.id, e);
          }
        }
      }
    }
  }
  return { bulkId, results: body.matchIds.map((id) => results.get(id)!) };
}

interface ActionOpts {
  /** `"simulator"` — действие пришло из staging-симулятора (API_CONTRACT §7). */
  via?: 'simulator';
}

/** Пересчёт раунда после изменения матча: SETTLED → пересчёт с нуля, LOCKED → расчёт, иначе ничего. */
async function recalcRound(
  tx: Tx,
  round: { id: string; status: string } | null,
): Promise<{ meta: Record<string, unknown> }> {
  if (!round) return { meta: {} };
  const changed = (r: SettleResult) => [...r.eliminatedEntryIds, ...r.revivedEntryIds];
  if (round.status === 'SETTLED') {
    const r = await resettleRoundTx(tx, round.id);
    return { meta: { resettledRoundId: round.id, changedEntryIds: changed(r) } };
  }
  if (round.status === 'LOCKED') {
    const r = await settleRoundTx(tx, round.id);
    return r.outcome === 'SETTLED'
      ? { meta: { settledRoundId: round.id, changedEntryIds: changed(r) } }
      : { meta: {} };
  }
  return { meta: {} };
}

async function loadMatchForUpdate(tx: Tx, id: string) {
  const head = await tx.match.findUnique({
    where: { id },
    select: { round: { select: { tournamentId: true } } },
  });
  if (!head) throw notFound('Match');
  if (head.round) await lockTournament(tx, head.round.tournamentId);
  return tx.match.findUniqueOrThrow({
    where: { id },
    include: { round: { select: { id: true, status: true } } },
  });
}

interface CancelOpts extends ActionOpts {
  bulkId?: string;
}

/** Отмена внутри транзакции вызывающего. `changed = false` — матч уже отменён (повтор без записи аудита). */
async function cancelTx(
  tx: Tx,
  deps: ServiceDeps,
  actorId: string,
  id: string,
  opts: CancelOpts,
): Promise<{ changed: boolean }> {
  const m = await loadMatchForUpdate(tx, id);
  if (m.status === 'CANCELLED') return { changed: false };

  const now = deps.clock.now();
  await tx.match.update({
    where: { id },
    data: {
      status: 'CANCELLED',
      winner: null,
      overriddenBy: actorId,
      overriddenAt: now,
    },
  });
  const { meta } = await recalcRound(tx, m.round);
  if (m.round && m.round.status !== 'SETTLED') {
    const active = await tx.match.count({
      where: { roundId: m.round.id, status: { not: 'CANCELLED' } },
    });
    if (active === 0)
      await tx.round.update({ where: { id: m.round.id }, data: { needsAdminDecision: true } });
  }
  await writeAudit(tx, deps.clock, {
    actorId,
    action: 'MATCH_CANCEL',
    entityType: 'Match',
    entityId: id,
    meta: {
      ...(opts.via ? { via: opts.via } : {}),
      ...(opts.bulkId ? { bulkId: opts.bulkId } : {}),
      ...meta,
    },
  });
  return { changed: true };
}

/**
 * Отмена матча (SPEC §9 п.4). Идемпотентно: повтор — 200 без записи аудита.
 * Матч SETTLED-раунда — пересчёт раунда движком (или 409 `ROUND_RESETTLE_FORBIDDEN`).
 */
export async function cancelMatch(
  deps: ServiceDeps,
  actorId: string,
  id: string,
  opts: ActionOpts = {},
) {
  await deps.db.$transaction((tx) => cancelTx(tx, deps, actorId, id, opts), { timeout: 30_000 });
  return matchItemById(deps.db, id, deps.clock.now());
}

function resultWinner(home: number, away: number): Pick {
  return home > away ? 'HOME' : home < away ? 'AWAY' : 'DRAW';
}

/** Ручной результат / повторная активация (SPEC §4). Пересчёт затронутого раунда — один раз, в той же транзакции. */
export async function overrideMatch(
  deps: ServiceDeps,
  actorId: string,
  id: string,
  body: OverrideBody,
  opts: ActionOpts = {},
) {
  if (body.status === undefined && body.homeScore === undefined && body.awayScore === undefined)
    throw new ApiError('VALIDATION_ERROR', 'Nothing to override');
  await deps.db.$transaction(
    async (tx) => {
      const m = await loadMatchForUpdate(tx, id);

      const status = body.status ?? m.status;
      const finished = status === 'FINISHED';
      const winner: Pick | null = finished ? (body.winner ?? m.winner) : null;
      if (finished && winner === null)
        throw new ApiError('VALIDATION_ERROR', 'FINISHED requires winner');
      if (winner === 'DRAW' && m.sport === 'BASKETBALL')
        throw new ApiError('VALIDATION_ERROR', 'DRAW is not allowed in BASKETBALL');
      // Если статус не меняется на FINISHED, счёт берём из тела, иначе остаётся прежним; смена статуса сбрасывает результат.
      const keepScores = body.status === undefined || body.status === m.status;
      let homeScore = body.homeScore ?? (keepScores ? m.homeScore : null);
      let awayScore = body.awayScore ?? (keepScores ? m.awayScore : null);
      if (finished && winner && homeScore !== null && awayScore !== null) {
        if (resultWinner(homeScore, awayScore) !== winner) {
          // Явно переданный счёт, противоречащий winner, — ошибка (Zod ловит пару в теле); устаревший счёт сбрасываем.
          if (body.homeScore !== undefined && body.awayScore !== undefined)
            throw new ApiError('VALIDATION_ERROR', 'Score does not match winner');
          homeScore = null;
          awayScore = null;
        }
      }

      const unchanged =
        m.overriddenAt !== null &&
        m.status === status &&
        m.winner === winner &&
        m.homeScore === homeScore &&
        m.awayScore === awayScore;
      if (unchanged) return;

      if (m.round?.status === 'SETTLED' && body.status !== 'FINISHED')
        throw new ApiError(
          'ROUND_RESETTLE_FORBIDDEN',
          'Only FINISHED override is allowed in a settled round',
        );

      const before = {
        status: m.status,
        winner: m.winner,
        homeScore: m.homeScore,
        awayScore: m.awayScore,
      };
      await tx.match.update({
        where: { id },
        data: {
          status,
          winner,
          homeScore,
          awayScore,
          overriddenBy: actorId,
          overriddenAt: deps.clock.now(),
        },
      });
      const { meta } = await recalcRound(tx, m.round);
      await writeAudit(tx, deps.clock, {
        actorId,
        action: 'MATCH_OVERRIDE',
        entityType: 'Match',
        entityId: id,
        meta: {
          ...(opts.via ? { via: opts.via } : {}),
          before,
          after: { status, winner, homeScore, awayScore },
          ...meta,
        },
      });
    },
    { timeout: 30_000 },
  );
  return matchItemById(deps.db, id, deps.clock.now());
}
