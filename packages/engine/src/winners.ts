import { formatPrizePerWinner, pickWinnersByTiebreak, type TiebreakCandidate } from './rules';
import { lockTournament, type Tx } from './tx';

export interface AssignWinnersResult {
  winnerEntryIds: string[];
  /** Кандидаты, не ставшие победителями (→ ELIMINATED, причина ROUND). */
  eliminatedEntryIds: string[];
  prizePerWinner: string | null;
  payoutUserIds: string[];
}

/**
 * Завершает турнир: тайбрейк кандидатов по точным `skillScore`, статусы WINNER/ELIMINATED,
 * `Tournament.prizePerWinner`, `Tournament.status = FINISHED`, создание `Payout` (SPEC §9 п.1–2).
 * Вызывается внутри транзакции с блокировкой турнира. Идемпотентна: повтор даёт те же значения,
 * выплаты не дублируются (`skipDuplicates` по `@@unique([userId, tournamentId])`).
 *
 * @param candidateEntryIds — кандидаты (забаненных среди них быть не должно; для надёжности отфильтровываются).
 * @param eliminatedInRound — индекс раунда для проигравших кандидатов (`null`, если расчётов не было).
 */
export async function assignWinnersAndFinish(
  tx: Tx,
  tournamentId: string,
  candidateEntryIds: readonly string[],
  eliminatedInRound: number | null,
): Promise<AssignWinnersResult> {
  const tournament = await tx.tournament.findUniqueOrThrow({ where: { id: tournamentId } });

  const entries = candidateEntryIds.length
    ? await tx.entry.findMany({
        where: { id: { in: [...candidateEntryIds] }, tournamentId, user: { isBanned: false } },
        include: {
          user: { select: { id: true, walletAddress: true } },
          predictions: {
            where: { match: { round: { tournamentId } } },
            select: {
              skillScore: true,
              match: { select: { homeScore: true, awayScore: true, status: true } },
            },
          },
        },
        orderBy: { id: 'asc' },
      })
    : [];

  const candidates: TiebreakCandidate[] = entries.map((e) => ({
    entryId: e.id,
    predictions: e.predictions
      .filter((p) => p.match.status === 'FINISHED')
      .map((p) => ({
        skillScore: p.skillScore,
        homeScore: p.match.homeScore,
        awayScore: p.match.awayScore,
      })),
  }));
  const winnerIds = pickWinnersByTiebreak(candidates);
  const winnerSet = new Set(winnerIds);
  const loserIds = entries.filter((e) => !winnerSet.has(e.id)).map((e) => e.id);

  if (winnerIds.length) {
    await tx.entry.updateMany({
      where: { id: { in: winnerIds } },
      data: { status: 'WINNER', eliminatedInRound: null, eliminationReason: null },
    });
  }
  if (loserIds.length) {
    await tx.entry.updateMany({
      where: { id: { in: loserIds } },
      data: { status: 'ELIMINATED', eliminatedInRound, eliminationReason: 'ROUND' },
    });
  }

  const prize = formatPrizePerWinner(tournament.prizePool.toFixed(2), winnerIds.length);
  await tx.tournament.update({
    where: { id: tournamentId },
    data: { status: 'FINISHED', ...(prize !== null ? { prizePerWinner: prize } : {}) },
  });

  const payoutUserIds: string[] = [];
  if (prize !== null) {
    const rows = entries
      .filter((e) => winnerSet.has(e.id) && e.user.walletAddress)
      .map((e) => ({
        userId: e.user.id,
        tournamentId,
        walletAddress: e.user.walletAddress!,
        amount: prize,
      }));
    if (rows.length) await tx.payout.createMany({ data: rows, skipDuplicates: true });
    payoutUserIds.push(...rows.map((r) => r.userId));
  }

  return {
    winnerEntryIds: winnerIds,
    eliminatedEntryIds: loserIds,
    prizePerWinner: prize,
    payoutUserIds,
  };
}

/** Индекс последнего SETTLED-раунда турнира (`null`, если расчётов не было). */
export async function lastSettledIndex(tx: Tx, tournamentId: string): Promise<number | null> {
  const r = await tx.round.findFirst({
    where: { tournamentId, status: 'SETTLED' },
    orderBy: { index: 'desc' },
    select: { index: true },
  });
  return r?.index ?? null;
}

/**
 * Ручное завершение `RUNNING → FINISHED` (API_CONTRACT §6): кандидаты — все `ALIVE`, тайбрейк, выплаты.
 * Вызывается админским эндпоинтом в одной транзакции с записью аудита.
 */
export async function finishTournamentManually(
  tx: Tx,
  tournamentId: string,
): Promise<AssignWinnersResult> {
  await lockTournament(tx, tournamentId);
  const alive = await tx.entry.findMany({
    where: { tournamentId, status: 'ALIVE' },
    select: { id: true },
  });
  return assignWinnersAndFinish(
    tx,
    tournamentId,
    alive.map((e) => e.id),
    await lastSettledIndex(tx, tournamentId),
  );
}
