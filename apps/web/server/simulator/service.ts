import {
  FakeSportsProvider,
  lockRoundTx,
  runSyncIteration,
  settleRound,
  type SettleResult,
} from '@kiskis/engine';
import {
  ApiError,
  loadAuthEnv,
  type Pick,
  type simulatorProviderFixtureSchema,
  type simulatorResultBodySchema,
} from '@kiskis/shared';
import type { z } from 'zod';
import type { Deps, SimulatorControl } from '../deps';
import { cancelMatch, overrideMatch } from '../services/admin/matches';
import { queueLive, queueLiveMatches, queueLiveRound } from '../live/collect';

type ResultBody = z.infer<typeof simulatorResultBodySchema>;
type FixtureBody = z.infer<typeof simulatorProviderFixtureSchema>;

/** `{ now }` — выставить время, `{ shiftSeconds }` — сдвинуть. Затем сразу ставит tick воркера. */
export async function setClock(
  deps: Deps,
  sim: SimulatorControl,
  body: { now: string } | { shiftSeconds: number },
) {
  if ('now' in body) await sim.setNow(new Date(body.now));
  else await sim.shiftBy(body.shiftSeconds * 1000);
  // Сдвиг часов — широковещательно: все открытые потоки получают снимок с новым `serverNow`.
  queueLive({ tournamentId: null, kind: 'clock' });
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
  queueLive({ tournamentId: null, kind: 'clock' });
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
  queueLiveRound(roundId);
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

/** Одна итерация воркера синка против fake-провайдера (с импортом фикстур из окна, как на staging-воркере). */
export async function syncNow(deps: Deps) {
  const r = await runSyncIteration(deps.db, fakeProvider(deps), deps.clock, {
    createFromWindow: true,
  });
  if (r.created > 0 || r.updated > 0) queueLiveMatches(r.matchIds);
  return {
    created: r.created,
    updated: r.updated,
    skippedOverridden: r.skippedOverridden,
    skippedLocked: r.skippedLocked,
  };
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
