import { ApiError, isExactSkillScore, publicName, type LeaderboardResponse } from '@kiskis/shared';
import type { ServiceDeps } from './common';
import { getVisibleTournament } from './tournaments';

interface Row {
  userId: string;
  publicName: string;
  correctPicks: number;
  roundsPassed: number;
  exactSkillScores: number;
  status: 'ALIVE' | 'ELIMINATED' | 'WINNER';
  createdAt: number;
  entryId: string;
}

/**
 * Лидерборд турнира (SPEC §2.5, API_CONTRACT §4). Считается из `Prediction`, без журнала очков.
 * Порядок: пройденные раунды ↓, угаданные ↓, точные skillScore ↓; далее стабильно по дате вступления и id.
 * TODO(perf): агрегация в памяти — перенести в SQL (GROUP BY entryId) до роста турниров;
 * см. follow-up задачу «Leaderboard: SQL-агрегация».
 * Учитываются только прогнозы на матчи, входящие в раунды этого турнира. Курсор — смещение.
 */
export async function getLeaderboard(
  deps: ServiceDeps,
  tournamentId: string,
  q: { limit: number; cursor?: string },
): Promise<LeaderboardResponse> {
  await getVisibleTournament(deps, tournamentId);
  const offset = q.cursor === undefined ? 0 : Number(q.cursor);
  if (!Number.isInteger(offset) || offset < 0)
    throw new ApiError('VALIDATION_ERROR', 'Invalid cursor');

  const [entries, settled, predictions] = await Promise.all([
    deps.db.entry.findMany({
      where: { tournamentId },
      include: { user: { select: { id: true, displayName: true } } },
    }),
    deps.db.round.findMany({ where: { tournamentId, status: 'SETTLED' }, select: { index: true } }),
    deps.db.prediction.findMany({
      where: { entry: { tournamentId }, match: { round: { tournamentId }, status: 'FINISHED' } },
      select: {
        entryId: true,
        pick: true,
        skillScore: true,
        match: { select: { winner: true, homeScore: true, awayScore: true } },
      },
    }),
  ]);

  const correct = new Map<string, number>();
  const exact = new Map<string, number>();
  for (const p of predictions) {
    if (p.match.winner !== null && p.match.winner === p.pick)
      correct.set(p.entryId, (correct.get(p.entryId) ?? 0) + 1);
    if (isExactSkillScore(p.skillScore, p.match.homeScore, p.match.awayScore)) {
      exact.set(p.entryId, (exact.get(p.entryId) ?? 0) + 1);
    }
  }

  const rows: Row[] = entries.map((e) => ({
    entryId: e.id,
    userId: e.user.id,
    publicName: publicName(e.user),
    status: e.status,
    createdAt: e.createdAt.getTime(),
    correctPicks: correct.get(e.id) ?? 0,
    exactSkillScores: exact.get(e.id) ?? 0,
    roundsPassed: settled.filter(
      (r) => e.eliminatedInRound === null || r.index < e.eliminatedInRound,
    ).length,
  }));
  rows.sort(
    (a, b) =>
      b.roundsPassed - a.roundsPassed ||
      b.correctPicks - a.correctPicks ||
      b.exactSkillScores - a.exactSkillScores ||
      a.createdAt - b.createdAt ||
      a.entryId.localeCompare(b.entryId),
  );

  // Позиции: равные по (раунды, угаданные, точные) делят место (1,1,3).
  let position = 0;
  const ranked = rows.map((r, i) => {
    const prev = rows[i - 1];
    const tie =
      prev &&
      prev.roundsPassed === r.roundsPassed &&
      prev.correctPicks === r.correctPicks &&
      prev.exactSkillScores === r.exactSkillScores;
    if (!tie) position = i + 1;
    return { position, ...r };
  });

  const page = ranked.slice(offset, offset + q.limit);
  return {
    items: page.map((r) => ({
      position: r.position,
      userId: r.userId,
      publicName: r.publicName,
      correctPicks: r.correctPicks,
      roundsPassed: r.roundsPassed,
      exactSkillScores: r.exactSkillScores,
      status: r.status,
    })),
    nextCursor: offset + q.limit < ranked.length ? String(offset + q.limit) : null,
    aliveCount: entries.filter((e) => e.status === 'ALIVE').length,
    totalCount: entries.length,
  };
}
