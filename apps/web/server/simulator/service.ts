import {
  FakeSportsProvider,
  lockRoundTx,
  runCompetitionsImport,
  runSyncIteration,
  setProviderUsage,
  settleRound,
  type SettleResult,
} from '@kiskis/engine';
import {
  ApiError,
  loadAuthEnv,
  type Pick,
  type simulatorProviderCompetitionSchema,
  type simulatorProviderFixtureSchema,
  type simulatorProviderUsageBodySchema,
  type simulatorResultBodySchema,
} from '@kiskis/shared';
import type { z } from 'zod';
import type { Deps, SimulatorControl } from '../deps';
import { cancelMatch, overrideMatch } from '../services/admin/matches';

type ResultBody = z.infer<typeof simulatorResultBodySchema>;
type FixtureBody = z.infer<typeof simulatorProviderFixtureSchema>;
type CompetitionBody = z.infer<typeof simulatorProviderCompetitionSchema>;
type UsageBody = z.infer<typeof simulatorProviderUsageBodySchema>;

/** `{ now }` — выставить время, `{ shiftSeconds }` — сдвинуть. Затем сразу ставит tick воркера. */
export async function setClock(
  deps: Deps,
  sim: SimulatorControl,
  body: { now: string } | { shiftSeconds: number },
) {
  if ('now' in body) await sim.setNow(new Date(body.now));
  else await sim.shiftBy(body.shiftSeconds * 1000);
  let tickEnqueued = true;
  try {
    await sim.enqueueTick();
  } catch (e) {
    tickEnqueued = false; // Redis/воркер недоступны: время уже сдвинуто, воркер подхватит по расписанию
    console.error('[simulator] enqueue tick failed', e);
  }
  return { now: deps.clock.now().toISOString(), tickEnqueued };
}

export async function resetClock(deps: Deps, sim: SimulatorControl) {
  await sim.reset();
  return { now: deps.clock.now().toISOString() };
}

const winnerOf = (home: number, away: number): Pick =>
  home > away ? 'HOME' : home < away ? 'AWAY' : 'DRAW';

/** Принудительный исход через ту же доменную логику, что админские cancel / override (аудит `meta.via = "simulator"`). */
export async function forceMatchResult(deps: Deps, adminId: string, id: string, body: ResultBody) {
  if (body.status === 'CANCELLED') {
    if (body.winner || body.homeScore !== undefined || body.awayScore !== undefined)
      throw new ApiError('VALIDATION_ERROR', 'CANCELLED does not accept winner or scores');
    return cancelMatch(deps, adminId, id, { via: 'simulator' });
  }
  if ((body.homeScore === undefined) !== (body.awayScore === undefined))
    throw new ApiError('VALIDATION_ERROR', 'homeScore and awayScore must be given together');
  const winner =
    body.winner ??
    (body.homeScore !== undefined ? winnerOf(body.homeScore, body.awayScore!) : undefined);
  if (!winner) throw new ApiError('VALIDATION_ERROR', 'FINISHED requires winner or scores');
  if (body.homeScore !== undefined && winnerOf(body.homeScore, body.awayScore!) !== winner)
    throw new ApiError('VALIDATION_ERROR', 'Score does not match winner');
  return overrideMatch(
    deps,
    adminId,
    id,
    { status: 'FINISHED', winner, homeScore: body.homeScore, awayScore: body.awayScore },
    { via: 'simulator' },
  );
}

/**
 * Расчёт раунда. Если приём уже должен был закрыться по `Clock` (`lockAt <= now`), а тик ещё не отработал —
 * сначала закрывает раунд (как тик). Идемпотентно: SETTLED-раунд не меняется (`skipReason = ALREADY_SETTLED`).
 */
export async function settleRoundNow(
  deps: Deps,
  roundId: string,
): Promise<SettleResult & { roundStatus: string }> {
  const exists = await deps.db.round.findUnique({ where: { id: roundId }, select: { id: true } });
  if (!exists) throw new ApiError('NOT_FOUND', 'Round not found');
  await deps.db.$transaction((tx) => lockRoundTx(tx, roundId, deps.clock.now()));
  const res = await settleRound(deps.db, roundId);
  const round = await deps.db.round.findUniqueOrThrow({
    where: { id: roundId },
    select: { status: true },
  });
  return { ...res, roundStatus: round.status };
}

function fakeProvider(deps: Deps): FakeSportsProvider {
  const p = deps.getProvider();
  if (!(p instanceof FakeSportsProvider)) throw new ApiError('NOT_FOUND', 'Not found');
  return p;
}

export async function putFixture(deps: Deps, externalId: string, body: FixtureBody) {
  await fakeProvider(deps).setFixture(externalId, body);
  return { externalId, ...body };
}

export async function putCompetition(deps: Deps, externalId: string, body: CompetitionBody) {
  await fakeProvider(deps).setCompetition(externalId, body);
  return { externalId, ...body };
}

/**
 * Одна итерация воркера синка против fake-провайдера (с импортом фикстур без соревнования из окна, как на
 * staging-воркере; триггер `SIMULATOR`, приоритет квоты — как у синка живых матчей).
 */
export async function syncNow(deps: Deps) {
  const r = await runSyncIteration(deps.db, fakeProvider(deps), deps.clock, {
    createFromWindow: true,
    trigger: 'SIMULATOR',
  });
  return {
    created: r.created,
    updated: r.updated,
    skippedOverridden: r.skippedOverridden,
    skippedLocked: r.skippedLocked,
    quotaExhausted: r.quotaExhausted === true,
  };
}

/** Одна итерация ежедневного импорта tracked-соревнований по `Clock.now()` (триггер `SIMULATOR`). */
export async function importTrackedNow(deps: Deps) {
  const competitions = await runCompetitionsImport(
    deps.db,
    fakeProvider(deps),
    deps.clock,
    'SIMULATOR',
  );
  return { competitions };
}

/** Задать счётчик квоты на сегодня (UTC-сутки `Clock`). */
export async function putProviderUsage(deps: Deps, body: UsageBody) {
  fakeProvider(deps);
  await setProviderUsage(deps.db, deps.clock, body.provider, body.requests, body.remainingReported);
  return body;
}

export const SESSION_MAX_AGE_SECONDS = 7 * 24 * 3600;

/**
 * Сессия Auth.js (JWT, только `sub`) для не-админа. Cookie совместима с `auth()`:
 * имя `authjs.session-token` (на https — `__Secure-` префикс), соль = имя cookie.
 */
export async function loginAs(deps: Deps, userId: string, secure: boolean) {
  const user = await deps.db.user.findUnique({
    where: { id: userId },
    select: { id: true, role: true },
  });
  if (!user) throw new ApiError('NOT_FOUND', 'User not found');
  if (user.role !== 'PLAYER') throw new ApiError('FORBIDDEN', 'Cannot log in as an admin');
  const name = secure ? '__Secure-authjs.session-token' : 'authjs.session-token';
  const token = await encodeSessionToken(user.id, name);
  const cookie = [
    `${name}=${token}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${SESSION_MAX_AGE_SECONDS}`,
    ...(secure ? ['Secure'] : []),
  ].join('; ');
  return { body: { userId: user.id }, cookie };
}

async function encodeSessionToken(sub: string, salt: string): Promise<string> {
  const { encode } = await import('next-auth/jwt');
  return encode({
    token: { sub },
    secret: loadAuthEnv().AUTH_SECRET,
    salt,
    maxAge: SESSION_MAX_AGE_SECONDS,
  });
}
