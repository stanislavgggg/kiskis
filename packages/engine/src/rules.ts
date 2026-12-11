import { isExactSkillScore, type Pick } from '@kiskis/shared';

/**
 * Чистые функции расчёта (SPEC §2.2, §9 п.1). Без БД и времени — полностью покрыты unit-тестами.
 */

export interface RuleMatch {
  id: string;
  status: 'SCHEDULED' | 'LIVE' | 'FINISHED' | 'CANCELLED';
  winner: Pick | null;
}

export type RoundReadiness =
  /** Есть матчи, не дошедшие до FINISHED/CANCELLED (или FINISHED без winner). */
  | 'NOT_READY'
  /** Все матчи CANCELLED (или матчей нет) — расчёт не выполняется, нужен админ. */
  | 'NEEDS_ADMIN_DECISION'
  | 'READY';

export function roundReadiness(matches: readonly RuleMatch[]): RoundReadiness {
  const active = matches.filter((m) => m.status !== 'CANCELLED');
  if (active.length === 0) return 'NEEDS_ADMIN_DECISION';
  const done = active.every((m) => m.status === 'FINISHED' && m.winner !== null);
  return done ? 'READY' : 'NOT_READY';
}

/**
 * Выживает ли участие: по всем не отменённым матчам есть прогноз и он равен `winner`.
 * Пропуск = выбытие. `skillScore` не участвует. Матчи должны быть готовы (`roundReadiness === READY`).
 */
export function survivesRound(
  matches: readonly RuleMatch[],
  picks: ReadonlyMap<string, Pick>,
): boolean {
  for (const m of matches) {
    if (m.status === 'CANCELLED') continue;
    const pick = picks.get(m.id);
    if (pick === undefined || pick !== m.winner) return false;
  }
  return true;
}

export interface TiebreakCandidate {
  entryId: string;
  /** Прогнозы участия по матчам турнира с результатом (для подсчёта точных skillScore). */
  predictions: ReadonlyArray<{
    skillScore: string | null;
    homeScore: number | null;
    awayScore: number | null;
  }>;
}

export function exactSkillCount(c: TiebreakCandidate): number {
  return c.predictions.filter((p) => isExactSkillScore(p.skillScore, p.homeScore, p.awayScore))
    .length;
}

/**
 * Тайбрейк кандидатов (SPEC §9 п.1): победители — все кандидаты с максимумом точных skillScore.
 * Порядок результата — как у входа. Пустой вход → пусто.
 */
export function pickWinnersByTiebreak(candidates: readonly TiebreakCandidate[]): string[] {
  if (candidates.length === 0) return [];
  const scored = candidates.map((c) => ({ id: c.entryId, n: exactSkillCount(c) }));
  const best = Math.max(...scored.map((s) => s.n));
  return scored.filter((s) => s.n === best).map((s) => s.id);
}

/** floor(prizePool × 100 / N) / 100 в виде "50.00"; `null`, если победителей нет. */
export function formatPrizePerWinner(prizePool: string, winners: number): string | null {
  if (winners <= 0) return null;
  const m = /^(\d+)(?:\.(\d{1,2}))?$/.exec(prizePool);
  if (!m) throw new Error(`invalid prizePool: ${prizePool}`);
  const cents = BigInt(m[1]!) * 100n + BigInt((m[2] ?? '').padEnd(2, '0') || '0');
  const per = cents / BigInt(winners);
  return `${per / 100n}.${String(per % 100n).padStart(2, '0')}`;
}

export type WinnerDecision =
  { kind: 'CONTINUE' } | { kind: 'WINNER'; entryId: string } | { kind: 'TIEBREAK_CANDIDATES' };

/** Решение по числу ALIVE после расчёта (SPEC §9 п.1). */
export function decideAfterSettle(aliveEntryIds: readonly string[]): WinnerDecision {
  if (aliveEntryIds.length >= 2) return { kind: 'CONTINUE' };
  if (aliveEntryIds.length === 1) return { kind: 'WINNER', entryId: aliveEntryIds[0]! };
  return { kind: 'TIEBREAK_CANDIDATES' };
}
