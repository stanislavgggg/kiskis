import { lockTournament } from '@kiskis/engine';
import { ApiError, type adminRoundCreateSchema, type adminRoundPatchSchema } from '@kiskis/shared';
import type { z } from 'zod';
import { iso, isUniqueViolation, type ServiceDeps, type Tx } from '../common';
import { notFound, roundDto, writeAudit } from './common';

type CreateBody = z.infer<typeof adminRoundCreateSchema>;
type PatchBody = z.infer<typeof adminRoundPatchSchema>;

async function loadRound(tx: Tx, roundId: string) {
  const r = await tx.round.findUnique({
    where: { id: roundId },
    include: {
      tournament: { select: { id: true, sport: true, status: true } },
      matches: { select: { id: true, startsAt: true, status: true }, orderBy: { startsAt: 'asc' } },
    },
  });
  if (!r) throw notFound('Round');
  return r;
}

/** Самый ранний `startsAt` не отменённых матчей (`null`, если таких нет). */
function earliestKickoff(matches: { startsAt: Date; status: string }[]): Date | null {
  const times = matches.filter((m) => m.status !== 'CANCELLED').map((m) => m.startsAt.getTime());
  return times.length ? new Date(Math.min(...times)) : null;
}

export async function listRounds(deps: ServiceDeps, tournamentId: string) {
  const t = await deps.db.tournament.findUnique({
    where: { id: tournamentId },
    select: { id: true },
  });
  if (!t) throw notFound('Tournament');
  const rounds = await deps.db.round.findMany({
    where: { tournamentId },
    orderBy: { index: 'asc' },
    include: { matches: { select: { id: true }, orderBy: { startsAt: 'asc' } } },
  });
  return { items: rounds.map((r) => roundDto(r)), nextCursor: null };
}

export async function createRound(
  deps: ServiceDeps,
  actorId: string,
  tournamentId: string,
  body: CreateBody,
) {
  try {
    return await deps.db.$transaction(async (tx) => {
      await lockTournament(tx, tournamentId);
      const t = await tx.tournament.findUnique({ where: { id: tournamentId } });
      if (!t) throw notFound('Tournament');

      // Конструктор (GGG-117): раунд + состав одной операцией; `lockAt` по умолчанию — самый ранний старт.
      let lockAt: Date;
      if (body.matchIds) {
        const found = await tx.match.findMany({
          where: { id: { in: body.matchIds } },
          select: { id: true, startsAt: true },
        });
        if (found.length !== body.matchIds.length) throw notFound('Match');
        lockAt = body.lockAt
          ? new Date(body.lockAt)
          : new Date(Math.min(...found.map((m) => m.startsAt.getTime())));
        if (lockAt <= deps.clock.now()) throw new ApiError('LOCK_IN_PAST', 'lockAt is in the past');
      } else {
        lockAt = new Date(body.lockAt!);
      }

      if (t.status === 'FINISHED')
        throw new ApiError('ROUND_NOT_EDITABLE', 'Tournament is finished');
      let index = body.index;
      if (index === undefined) {
        const last = await tx.round.aggregate({ where: { tournamentId }, _max: { index: true } });
        index = (last._max.index ?? 0) + 1;
      }
      const dup = await tx.round.findUnique({
        where: { tournamentId_index: { tournamentId, index } },
        select: { id: true },
      });
      if (dup) throw new ApiError('ROUND_INDEX_TAKEN', `Round index ${index} already exists`);
      const r = await tx.round.create({ data: { tournamentId, index, lockAt } });
      let matchIds: string[] | undefined;
      if (body.matchIds) {
        // Состав и его проверки — как у `PUT .../matches`; любая ошибка откатывает и раунд.
        await setRoundMatchesTx(tx, deps, actorId, r.id, body.matchIds, { audit: false });
        matchIds = [...body.matchIds];
      }
      await writeAudit(tx, deps.clock, {
        actorId,
        action: 'ROUND_CREATE',
        entityType: 'Round',
        entityId: r.id,
        meta: { index: r.index, lockAt: iso(r.lockAt), ...(matchIds ? { matchIds } : {}) },
      });
      if (!matchIds) return roundDto(r, []);
      const fresh = await tx.round.findUniqueOrThrow({
        where: { id: r.id },
        include: { matches: { select: { id: true }, orderBy: { startsAt: 'asc' } } },
      });
      return roundDto(fresh);
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw new ApiError('ROUND_INDEX_TAKEN', 'Round index already exists');
    throw e;
  }
}

export async function patchRound(
  deps: ServiceDeps,
  actorId: string,
  roundId: string,
  body: PatchBody,
) {
  return deps.db.$transaction(async (tx) => {
    const head = await tx.round.findUnique({
      where: { id: roundId },
      select: { tournamentId: true },
    });
    if (!head) throw notFound('Round');
    await lockTournament(tx, head.tournamentId);
    const r = await loadRound(tx, roundId);
    const newLock = new Date(body.lockAt);
    const earliest = earliestKickoff(r.matches);
    const ids = r.matches.map((m) => m.id);

    if ('postpone' in body) {
      // Перенос (SPEC §9 п.3): проверки по порядку.
      if (r.tournament.status === 'FINISHED' || r.status === 'SETTLED')
        throw new ApiError('ROUND_NOT_EDITABLE', 'Round cannot be postponed');
      if (newLock <= deps.clock.now()) throw new ApiError('LOCK_IN_PAST', 'lockAt is in the past');
      if (earliest && newLock > earliest)
        throw new ApiError('LOCK_AFTER_KICKOFF', 'lockAt is after the earliest kickoff');
      // Повтор уже применённого переноса ничего не меняет — без записи.
      if (
        r.status === 'PENDING' &&
        !r.needsAdminDecision &&
        r.postponedAt !== null &&
        r.lockAt.getTime() === newLock.getTime()
      )
        return roundDto(r, ids);
      const updated = await tx.round.update({
        where: { id: roundId },
        data: {
          lockAt: newLock,
          status: 'PENDING',
          postponedAt: deps.clock.now(),
          needsAdminDecision: false,
        },
      });
      await writeAudit(tx, deps.clock, {
        actorId,
        action: 'ROUND_POSTPONE',
        entityType: 'Round',
        entityId: roundId,
        meta: { fromStatus: r.status, oldLockAt: iso(r.lockAt), newLockAt: iso(newLock) },
      });
      return roundDto(updated, ids);
    }

    if (r.tournament.status === 'FINISHED' || r.status !== 'PENDING')
      throw new ApiError('ROUND_NOT_EDITABLE', 'Only PENDING rounds can change lockAt');
    if (earliest && newLock > earliest)
      throw new ApiError('LOCK_AFTER_KICKOFF', 'lockAt is after the earliest kickoff');
    if (r.lockAt.getTime() === newLock.getTime()) return roundDto(r, ids);
    const updated = await tx.round.update({ where: { id: roundId }, data: { lockAt: newLock } });
    await writeAudit(tx, deps.clock, {
      actorId,
      action: 'ROUND_UPDATE',
      entityType: 'Round',
      entityId: roundId,
      meta: { oldLockAt: iso(r.lockAt), newLockAt: iso(newLock) },
    });
    return roundDto(updated, ids);
  });
}

/**
 * Состав матчей раунда внутри транзакции (1–5; инварианты lockAt/sport). Исключённые матчи получают `roundId = null`.
 * `audit = false` — запись пишет вызывающий (конструктор раунда пишет один `ROUND_CREATE`).
 */
async function setRoundMatchesTx(
  tx: Tx,
  deps: ServiceDeps,
  actorId: string,
  roundId: string,
  matchIds: string[],
  opts: { audit: boolean },
) {
  const r = await loadRound(tx, roundId);
  if (r.tournament.status === 'FINISHED' || r.status !== 'PENDING')
    throw new ApiError('ROUND_NOT_EDITABLE', 'Only PENDING rounds can change matches');

  const matches = await tx.match.findMany({ where: { id: { in: matchIds } } });
  if (matches.length !== matchIds.length) throw notFound('Match');
  const current = new Set(r.matches.map((m) => m.id));
  for (const m of matches) {
    if (m.roundId && m.roundId !== roundId)
      throw new ApiError('MATCH_IN_OTHER_ROUND', `Match ${m.id} already belongs to another round`);
    if (m.sport !== r.tournament.sport)
      throw new ApiError('SPORT_MISMATCH', 'Match sport differs from tournament sport');
    if (m.startsAt < r.lockAt)
      throw new ApiError('LOCK_AFTER_KICKOFF', 'Match starts before the round lockAt');
    if (!current.has(m.id) && (m.status === 'CANCELLED' || m.status === 'FINISHED'))
      throw new ApiError('MATCH_NOT_PREDICTABLE', 'Match is cancelled or finished');
  }

  const before = r.matches.map((m) => m.id).sort();
  const after = [...matchIds].sort();
  const ordered = [...matches].sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
  if (before.length === after.length && before.every((id, i) => id === after[i]))
    return roundDto(
      r,
      ordered.map((m) => m.id),
    );

  const wanted = new Set(matchIds);
  const removed = before.filter((id) => !wanted.has(id));
  if (removed.length)
    await tx.match.updateMany({ where: { id: { in: removed } }, data: { roundId: null } });
  await tx.match.updateMany({ where: { id: { in: matchIds } }, data: { roundId } });

  if (opts.audit)
    await writeAudit(tx, deps.clock, {
      actorId,
      action: 'ROUND_MATCHES_SET',
      entityType: 'Round',
      entityId: roundId,
      meta: { before, after },
    });
  const fresh = await tx.round.findUniqueOrThrow({ where: { id: roundId } });
  return roundDto(
    fresh,
    ordered.map((m) => m.id),
  );
}

async function lockRoundTournament(tx: Tx, roundId: string): Promise<void> {
  const head = await tx.round.findUnique({
    where: { id: roundId },
    select: { tournamentId: true },
  });
  if (!head) throw notFound('Round');
  await lockTournament(tx, head.tournamentId);
}

/** `PUT /api/admin/rounds/:roundId/matches` — задать состав целиком. */
export async function setRoundMatches(
  deps: ServiceDeps,
  actorId: string,
  roundId: string,
  matchIds: string[],
) {
  return deps.db.$transaction(async (tx) => {
    await lockRoundTournament(tx, roundId);
    return setRoundMatchesTx(tx, deps, actorId, roundId, matchIds, { audit: true });
  });
}

/**
 * `POST /api/admin/rounds/:roundId/matches/add` — «Добавить в раунд» (GGG-117): новый состав = текущий ∪ `matchIds`.
 * Больше 5 в новом составе — 422 `ROUND_MATCH_LIMIT` (до проверок отдельных матчей); дальше — проверки `PUT`.
 */
export async function addRoundMatches(
  deps: ServiceDeps,
  actorId: string,
  roundId: string,
  matchIds: string[],
) {
  return deps.db.$transaction(async (tx) => {
    await lockRoundTournament(tx, roundId);
    const current = await tx.match.findMany({ where: { roundId }, select: { id: true } });
    const union = [...new Set([...current.map((m) => m.id), ...matchIds])];
    if (union.length > 5)
      throw new ApiError('ROUND_MATCH_LIMIT', 'A round can have at most 5 matches');
    return setRoundMatchesTx(tx, deps, actorId, roundId, union, { audit: true });
  });
}
