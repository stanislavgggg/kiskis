import type { Clock } from '@kiskis/shared';
import { settleRound, type SettleResult } from './round';
import { lockTournament, type Db, type Tx } from './tx';

export interface LockResult {
  roundId: string;
  outcome: 'LOCKED' | 'SKIPPED';
  needsAdminDecision: boolean;
  tournamentStarted: boolean;
}

/**
 * Закрытие приёма прогнозов одного раунда (SPEC §9 п.1, API_CONTRACT §8). Время — только `now` от `Clock`.
 * Идемпотентно: раунд не в PENDING, ещё не наступивший `lockAt`, `needsAdminDecision = true`
 * (перенос матча раньше `lockAt`) и турниры DRAFT/FINISHED не обрабатываются.
 * Все матчи CANCELLED (или матчей нет) → раунд LOCKED с `needsAdminDecision = true`.
 * Турнир `OPEN` → `RUNNING` в той же транзакции.
 */
export async function lockRoundTx(tx: Tx, roundId: string, now: Date): Promise<LockResult> {
  const skip: LockResult = {
    roundId,
    outcome: 'SKIPPED',
    needsAdminDecision: false,
    tournamentStarted: false,
  };
  const head = await tx.round.findUnique({
    where: { id: roundId },
    select: { tournamentId: true },
  });
  if (!head) return skip;
  await lockTournament(tx, head.tournamentId);

  const round = await tx.round.findUniqueOrThrow({
    where: { id: roundId },
    include: { tournament: { select: { status: true } } },
  });
  if (round.status !== 'PENDING' || round.needsAdminDecision) return skip;
  if (round.lockAt.getTime() > now.getTime()) return skip;
  const ts = round.tournament.status;
  if (ts !== 'OPEN' && ts !== 'RUNNING') return skip;

  const active = await tx.match.count({ where: { roundId, status: { not: 'CANCELLED' } } });
  const needsAdminDecision = active === 0;
  await tx.round.update({
    where: { id: roundId },
    data: { status: 'LOCKED', ...(needsAdminDecision ? { needsAdminDecision: true } : {}) },
  });
  let tournamentStarted = false;
  if (ts === 'OPEN') {
    await tx.tournament.update({ where: { id: round.tournamentId }, data: { status: 'RUNNING' } });
    tournamentStarted = true;
  }
  return { roundId, outcome: 'LOCKED', needsAdminDecision, tournamentStarted };
}

/** Закрывает все раунды с `lockAt <= clock.now()`. Ошибка одного раунда не мешает остальным. */
export async function lockDueRounds(
  db: Db,
  clock: Clock,
  onError: (roundId: string, e: unknown) => void = () => {},
): Promise<LockResult[]> {
  const now = clock.now();
  const due = await db.round.findMany({
    where: {
      status: 'PENDING',
      needsAdminDecision: false,
      lockAt: { lte: now },
      tournament: { status: { in: ['OPEN', 'RUNNING'] } },
    },
    select: { id: true },
    orderBy: [{ lockAt: 'asc' }, { id: 'asc' }],
  });
  const out: LockResult[] = [];
  for (const r of due) {
    try {
      const res = await db.$transaction((tx) => lockRoundTx(tx, r.id, now));
      if (res.outcome === 'LOCKED') out.push(res);
    } catch (e) {
      onError(r.id, e);
    }
  }
  return out;
}

/** Рассчитывает готовые LOCKED-раунды в порядке (турнир, index). Идемпотентно. */
export async function settleReadyRounds(
  db: Db,
  onError: (roundId: string, e: unknown) => void = () => {},
): Promise<SettleResult[]> {
  const candidates = await db.round.findMany({
    where: {
      status: 'LOCKED',
      needsAdminDecision: false,
      tournament: { status: { in: ['OPEN', 'RUNNING'] } },
      matches: { some: {} },
      NOT: { matches: { some: { status: { in: ['SCHEDULED', 'LIVE'] } } } },
    },
    select: { id: true },
    orderBy: [{ tournamentId: 'asc' }, { index: 'asc' }],
  });
  const out: SettleResult[] = [];
  for (const r of candidates) {
    try {
      const res = await settleRound(db, r.id);
      if (res.outcome === 'SETTLED') out.push(res);
    } catch (e) {
      onError(r.id, e);
    }
  }
  return out;
}
