import type { Pick } from '@kiskis/shared';
import { EngineError } from './errors';
import { decideAfterSettle, roundReadiness, survivesRound, type RuleMatch } from './rules';
import { lockTournament, type Db, type Tx } from './tx';
import { assignWinnersAndFinish } from './winners';

export type SettleSkipReason =
  | 'ROUND_NOT_FOUND'
  | 'TOURNAMENT_NOT_ACTIVE'
  | 'ALREADY_SETTLED'
  | 'NOT_LOCKED'
  | 'NEEDS_ADMIN_DECISION'
  | 'MATCHES_NOT_READY'
  | 'PREVIOUS_ROUND_UNSETTLED';

export interface SettleResult {
  outcome: 'SETTLED' | 'SKIPPED';
  skipReason?: SettleSkipReason;
  roundId: string;
  /** ALIVE → ELIMINATED в этом расчёте (в т.ч. при пересчёте). */
  eliminatedEntryIds: string[];
  /** ELIMINATED → ALIVE при пересчёте после override. */
  revivedEntryIds: string[];
  tournamentFinished: boolean;
  winnerEntryIds: string[];
}

const skipped = (roundId: string, skipReason: SettleSkipReason): SettleResult => ({
  outcome: 'SKIPPED',
  skipReason,
  roundId,
  eliminatedEntryIds: [],
  revivedEntryIds: [],
  tournamentFinished: false,
  winnerEntryIds: [],
});

async function loadRoundMatches(tx: Tx, roundId: string): Promise<RuleMatch[]> {
  const rows = await tx.match.findMany({
    where: { roundId },
    select: { id: true, status: true, winner: true },
  });
  return rows;
}

async function loadPicks(
  tx: Tx,
  entryIds: string[],
  matchIds: string[],
): Promise<Map<string, Map<string, Pick>>> {
  const out = new Map<string, Map<string, Pick>>();
  if (!entryIds.length || !matchIds.length) return out;
  const preds = await tx.prediction.findMany({
    where: { entryId: { in: entryIds }, matchId: { in: matchIds } },
    select: { entryId: true, matchId: true, pick: true },
  });
  for (const p of preds) {
    let m = out.get(p.entryId);
    if (!m) out.set(p.entryId, (m = new Map()));
    m.set(p.matchId, p.pick);
  }
  return out;
}

/** Проверка победителя (SPEC §9 п.1) после расчёта / пересчёта. `baseEntryIds` — «живые перед раундом». */
async function checkWinner(
  tx: Tx,
  tournamentId: string,
  roundIndex: number,
  baseEntryIds: string[],
): Promise<{ finished: boolean; winnerEntryIds: string[] }> {
  const alive = await tx.entry.findMany({
    where: { tournamentId, status: 'ALIVE' },
    select: { id: true },
  });
  const decision = decideAfterSettle(alive.map((e) => e.id));
  if (decision.kind === 'CONTINUE') return { finished: false, winnerEntryIds: [] };
  const candidates = decision.kind === 'WINNER' ? [decision.entryId] : baseEntryIds;
  const res = await assignWinnersAndFinish(tx, tournamentId, candidates, roundIndex);
  return { finished: true, winnerEntryIds: res.winnerEntryIds };
}

/**
 * Расчёт раунда внутри транзакции (SPEC §2.2, API_CONTRACT §8). Идемпотентно: повторный вызов
 * для SETTLED-раунда ничего не меняет и никого не выбивает повторно.
 * Рассчитывает только `LOCKED`-раунд без `needsAdminDecision`, все не отменённые матчи которого FINISHED,
 * в `OPEN`/`RUNNING`-турнире, если все раунды с меньшим `index` уже SETTLED.
 */
export async function settleRoundTx(tx: Tx, roundId: string): Promise<SettleResult> {
  const head = await tx.round.findUnique({
    where: { id: roundId },
    select: { tournamentId: true },
  });
  if (!head) return skipped(roundId, 'ROUND_NOT_FOUND');
  await lockTournament(tx, head.tournamentId);

  const round = await tx.round.findUniqueOrThrow({
    where: { id: roundId },
    include: { tournament: { select: { id: true, status: true } } },
  });
  if (round.status === 'SETTLED') return skipped(roundId, 'ALREADY_SETTLED');
  if (round.tournament.status !== 'OPEN' && round.tournament.status !== 'RUNNING')
    return skipped(roundId, 'TOURNAMENT_NOT_ACTIVE');
  if (round.status !== 'LOCKED') return skipped(roundId, 'NOT_LOCKED');
  if (round.needsAdminDecision) return skipped(roundId, 'NEEDS_ADMIN_DECISION');

  const matches = await loadRoundMatches(tx, roundId);
  const readiness = roundReadiness(matches);
  if (readiness === 'NEEDS_ADMIN_DECISION') {
    // Все матчи отменены: никого не выбиваем, раунд ждёт решения админа (SPEC §2.2).
    await tx.round.update({ where: { id: roundId }, data: { needsAdminDecision: true } });
    return skipped(roundId, 'NEEDS_ADMIN_DECISION');
  }
  if (readiness === 'NOT_READY') return skipped(roundId, 'MATCHES_NOT_READY');

  const unsettledBefore = await tx.round.count({
    where: {
      tournamentId: round.tournamentId,
      index: { lt: round.index },
      status: { not: 'SETTLED' },
    },
  });
  if (unsettledBefore > 0) return skipped(roundId, 'PREVIOUS_ROUND_UNSETTLED');

  if (round.tournament.status === 'OPEN') {
    await tx.tournament.update({ where: { id: round.tournamentId }, data: { status: 'RUNNING' } });
  }

  const base = await tx.entry.findMany({
    where: { tournamentId: round.tournamentId, status: 'ALIVE', user: { isBanned: false } },
    select: { id: true },
    orderBy: { id: 'asc' },
  });
  const baseIds = base.map((e) => e.id);
  const picks = await loadPicks(
    tx,
    baseIds,
    matches.map((m) => m.id),
  );
  const eliminated = baseIds.filter(
    (id) => !survivesRound(matches, picks.get(id) ?? new Map<string, Pick>()),
  );
  if (eliminated.length) {
    await tx.entry.updateMany({
      where: { id: { in: eliminated } },
      data: { status: 'ELIMINATED', eliminatedInRound: round.index, eliminationReason: 'ROUND' },
    });
  }
  await tx.round.update({ where: { id: roundId }, data: { status: 'SETTLED' } });

  const w = await checkWinner(tx, round.tournamentId, round.index, baseIds);
  return {
    outcome: 'SETTLED',
    roundId,
    eliminatedEntryIds: eliminated,
    revivedEntryIds: [],
    tournamentFinished: w.finished,
    winnerEntryIds: w.winnerEntryIds,
  };
}

export async function settleRound(db: Db, roundId: string): Promise<SettleResult> {
  return db.$transaction((tx) => settleRoundTx(tx, roundId), { timeout: 30_000 });
}

/**
 * Пересчёт последнего SETTLED-раунда после override/cancel матча (SPEC §9 п.4, API_CONTRACT §6).
 * Пересчитывает с нуля по базе «живые перед раундом»: ALIVE + ELIMINATED(ROUND, этот раунд),
 * кроме забаненных (их и BAN-участия не трогает). Идемпотентен: повтор с теми же результатами ничего не меняет.
 * @throws EngineError ROUND_RESETTLE_FORBIDDEN — раунд не последний рассчитанный / турнир FINISHED / матчи не готовы.
 */
export async function resettleRoundTx(tx: Tx, roundId: string): Promise<SettleResult> {
  const head = await tx.round.findUnique({
    where: { id: roundId },
    select: { tournamentId: true },
  });
  if (!head) throw new EngineError('NOT_FOUND', 'Round not found');
  await lockTournament(tx, head.tournamentId);

  const round = await tx.round.findUniqueOrThrow({
    where: { id: roundId },
    include: { tournament: { select: { status: true } } },
  });
  const forbid = (msg: string) => new EngineError('ROUND_RESETTLE_FORBIDDEN', msg);
  if (round.status !== 'SETTLED') throw forbid('Round is not settled');
  if (round.tournament.status === 'FINISHED') throw forbid('Tournament is finished');
  const later = await tx.round.count({
    where: { tournamentId: round.tournamentId, status: 'SETTLED', index: { gt: round.index } },
  });
  if (later > 0) throw forbid('Only the last settled round can be re-settled');

  const matches = await loadRoundMatches(tx, roundId);
  if (roundReadiness(matches) !== 'READY') throw forbid('Round has no finished decisive matches');

  const base = await tx.entry.findMany({
    where: {
      tournamentId: round.tournamentId,
      user: { isBanned: false },
      OR: [
        { status: 'ALIVE' },
        { status: 'ELIMINATED', eliminationReason: 'ROUND', eliminatedInRound: round.index },
      ],
    },
    select: { id: true, status: true },
    orderBy: { id: 'asc' },
  });
  const baseIds = base.map((e) => e.id);
  const picks = await loadPicks(
    tx,
    baseIds,
    matches.map((m) => m.id),
  );

  const revived: string[] = [];
  const eliminated: string[] = [];
  for (const e of base) {
    const survives = survivesRound(matches, picks.get(e.id) ?? new Map<string, Pick>());
    if (survives && e.status === 'ELIMINATED') revived.push(e.id);
    if (!survives && e.status === 'ALIVE') eliminated.push(e.id);
  }
  if (revived.length) {
    await tx.entry.updateMany({
      where: { id: { in: revived } },
      data: { status: 'ALIVE', eliminatedInRound: null, eliminationReason: null },
    });
  }
  if (eliminated.length) {
    await tx.entry.updateMany({
      where: { id: { in: eliminated } },
      data: { status: 'ELIMINATED', eliminatedInRound: round.index, eliminationReason: 'ROUND' },
    });
  }

  const w = await checkWinner(tx, round.tournamentId, round.index, baseIds);
  return {
    outcome: 'SETTLED',
    roundId,
    eliminatedEntryIds: eliminated,
    revivedEntryIds: revived,
    tournamentFinished: w.finished,
    winnerEntryIds: w.winnerEntryIds,
  };
}

export async function resettleRound(db: Db, roundId: string): Promise<SettleResult> {
  return db.$transaction((tx) => resettleRoundTx(tx, roundId), { timeout: 30_000 });
}
