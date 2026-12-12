import { lockTournament } from '@kiskis/engine';
import { ApiError, type adminRoundCreateSchema, type adminRoundPatchSchema } from '@kiskis/shared';
import type { z } from 'zod';
import { iso, isUniqueViolation, type ServiceDeps, type Tx } from '../common';
import { queueLive, queueLiveRound } from '../../live/collect';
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
      if (t.status === 'FINISHED')
        throw new ApiError('ROUND_NOT_EDITABLE', 'Tournament is finished');
      const dup = await tx.round.findUnique({
        where: { tournamentId_index: { tournamentId, index: body.index } },
        select: { id: true },
      });
      if (dup) throw new ApiError('ROUND_INDEX_TAKEN', `Round index ${body.index} already exists`);
      const r = await tx.round.create({
        data: { tournamentId, index: body.index, lockAt: new Date(body.lockAt) },
      });
      await writeAudit(tx, deps.clock, {
        actorId,
        action: 'ROUND_CREATE',
        entityType: 'Round',
        entityId: r.id,
        meta: { index: r.index, lockAt: iso(r.lockAt) },
      });
      queueLive({ tournamentId, kind: 'round' });
      return roundDto(r, []);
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
      queueLiveRound(roundId);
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
    queueLiveRound(roundId);
    return roundDto(updated, ids);
  });
}

/** Состав матчей раунда (1–5; инварианты lockAt/sport). Исключённые матчи получают `roundId = null`. */
export async function setRoundMatches(
  deps: ServiceDeps,
  actorId: string,
  roundId: string,
  matchIds: string[],
) {
  return deps.db.$transaction(async (tx) => {
    const head = await tx.round.findUnique({
      where: { id: roundId },
      select: { tournamentId: true },
    });
    if (!head) throw notFound('Round');
    await lockTournament(tx, head.tournamentId);
    const r = await loadRound(tx, roundId);
    if (r.tournament.status === 'FINISHED' || r.status !== 'PENDING')
      throw new ApiError('ROUND_NOT_EDITABLE', 'Only PENDING rounds can change matches');

    const matches = await tx.match.findMany({ where: { id: { in: matchIds } } });
    if (matches.length !== matchIds.length) throw notFound('Match');
    const current = new Set(r.matches.map((m) => m.id));
    for (const m of matches) {
      if (m.roundId && m.roundId !== roundId)
        throw new ApiError(
          'MATCH_IN_OTHER_ROUND',
          `Match ${m.id} already belongs to another round`,
        );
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

    await writeAudit(tx, deps.clock, {
      actorId,
      action: 'ROUND_MATCHES_SET',
      entityType: 'Round',
      entityId: roundId,
      meta: { before, after },
    });
    queueLiveRound(roundId);
    const fresh = await tx.round.findUniqueOrThrow({ where: { id: roundId } });
    return roundDto(
      fresh,
      ordered.map((m) => m.id),
    );
  });
}
