import type { Sport } from './schemas/common';

export const SKILL_SCORE_REGEX = /^\d{1,3}-\d{1,3}$/;

export interface ParsedScore {
  home: number;
  away: number;
}

/** Разбор `H-A` (два целых 0–999). `null`, если формат неверен. */
export function parseSkillScore(value: string): ParsedScore | null {
  if (!SKILL_SCORE_REGEX.test(value)) return null;
  const [h, a] = value.split('-');
  return { home: Number(h), away: Number(a) };
}

/** Для баскетбола ничьей нет — равный счёт недопустим (API_CONTRACT §3 п.4). */
export function isSkillScoreAllowed(value: string, sport: Sport): boolean {
  const s = parseSkillScore(value);
  if (!s) return false;
  return sport === 'BASKETBALL' ? s.home !== s.away : true;
}

/** Точное попадание: skillScore равен фактическому счёту матча. */
export function isExactSkillScore(
  value: string | null,
  homeScore: number | null,
  awayScore: number | null,
): boolean {
  if (value === null || homeScore === null || awayScore === null) return false;
  const s = parseSkillScore(value);
  return s !== null && s.home === homeScore && s.away === awayScore;
}
