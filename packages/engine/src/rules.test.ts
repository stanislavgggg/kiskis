import { describe, expect, it } from 'vitest';
import {
  decideAfterSettle,
  exactSkillCount,
  formatPrizePerWinner,
  pickWinnersByTiebreak,
  roundReadiness,
  survivesRound,
  type RuleMatch,
} from './rules';

const fin = (id: string, winner: 'HOME' | 'DRAW' | 'AWAY'): RuleMatch => ({
  id,
  status: 'FINISHED',
  winner,
});
const canc = (id: string): RuleMatch => ({ id, status: 'CANCELLED', winner: null });
const live = (id: string): RuleMatch => ({ id, status: 'LIVE', winner: null });
const picks = (o: Record<string, 'HOME' | 'DRAW' | 'AWAY'>) => new Map(Object.entries(o));

describe('roundReadiness', () => {
  it('READY: все FINISHED', () => {
    expect(roundReadiness([fin('a', 'HOME'), fin('b', 'AWAY')])).toBe('READY');
  });
  it('READY: FINISHED + CANCELLED', () => {
    expect(roundReadiness([fin('a', 'HOME'), canc('b')])).toBe('READY');
  });
  it('NOT_READY: есть LIVE/SCHEDULED', () => {
    expect(roundReadiness([fin('a', 'HOME'), live('b')])).toBe('NOT_READY');
  });
  it('NOT_READY: FINISHED без winner', () => {
    expect(roundReadiness([{ id: 'a', status: 'FINISHED', winner: null }])).toBe('NOT_READY');
  });
  it('NEEDS_ADMIN_DECISION: все отменены / матчей нет', () => {
    expect(roundReadiness([canc('a'), canc('b')])).toBe('NEEDS_ADMIN_DECISION');
    expect(roundReadiness([])).toBe('NEEDS_ADMIN_DECISION');
  });
});

describe('survivesRound', () => {
  it('угадал все → выжил', () => {
    expect(
      survivesRound([fin('a', 'HOME'), fin('b', 'AWAY')], picks({ a: 'HOME', b: 'AWAY' })),
    ).toBe(true);
  });
  it('ошибся в одном → выбыл', () => {
    expect(
      survivesRound([fin('a', 'HOME'), fin('b', 'AWAY')], picks({ a: 'HOME', b: 'HOME' })),
    ).toBe(false);
  });
  it('ничья в футболе: DRAW выжил, HOME/AWAY выбыл', () => {
    const m = [fin('a', 'DRAW')];
    expect(survivesRound(m, picks({ a: 'DRAW' }))).toBe(true);
    expect(survivesRound(m, picks({ a: 'HOME' }))).toBe(false);
    expect(survivesRound(m, picks({ a: 'AWAY' }))).toBe(false);
  });
  it('пропуск прогноза = выбытие', () => {
    expect(survivesRound([fin('a', 'HOME'), fin('b', 'AWAY')], picks({ a: 'HOME' }))).toBe(false);
    expect(survivesRound([fin('a', 'HOME')], picks({}))).toBe(false);
  });
  it('отменённый матч не учитывается (ни прогноз, ни пропуск)', () => {
    const m = [fin('a', 'HOME'), canc('b')];
    expect(survivesRound(m, picks({ a: 'HOME' }))).toBe(true);
    expect(survivesRound(m, picks({ a: 'HOME', b: 'AWAY' }))).toBe(true);
    expect(survivesRound(m, picks({ b: 'AWAY' }))).toBe(false);
  });
});

describe('tiebreak', () => {
  const pred = (skill: string | null, h: number, a: number) => ({
    skillScore: skill,
    homeScore: h,
    awayScore: a,
  });
  it('exactSkillCount считает только точные попадания', () => {
    expect(
      exactSkillCount({
        entryId: 'x',
        predictions: [pred('2-0', 2, 0), pred('1-0', 2, 0), pred(null, 1, 1)],
      }),
    ).toBe(1);
  });
  it('один лучший', () => {
    expect(
      pickWinnersByTiebreak([
        { entryId: 'a', predictions: [pred('2-0', 2, 0)] },
        { entryId: 'b', predictions: [pred('0-0', 2, 0)] },
      ]),
    ).toEqual(['a']);
  });
  it('равенство → делят', () => {
    expect(
      pickWinnersByTiebreak([
        { entryId: 'a', predictions: [] },
        { entryId: 'b', predictions: [] },
      ]),
    ).toEqual(['a', 'b']);
  });
  it('пусто → пусто', () => {
    expect(pickWinnersByTiebreak([])).toEqual([]);
  });
});

describe('formatPrizePerWinner', () => {
  it('floor до 2 знаков, остаток не распределяется', () => {
    expect(formatPrizePerWinner('100.01', 2)).toBe('50.00');
    expect(formatPrizePerWinner('100.00', 3)).toBe('33.33');
    expect(formatPrizePerWinner('100.00', 1)).toBe('100.00');
    expect(formatPrizePerWinner('0.05', 2)).toBe('0.02');
    expect(formatPrizePerWinner('50', 1)).toBe('50.00');
    expect(formatPrizePerWinner('10.5', 1)).toBe('10.50');
  });
  it('нет победителей → null', () => {
    expect(formatPrizePerWinner('100.00', 0)).toBeNull();
  });
});

describe('decideAfterSettle', () => {
  it('0 / 1 / N живых', () => {
    expect(decideAfterSettle([])).toEqual({ kind: 'TIEBREAK_CANDIDATES' });
    expect(decideAfterSettle(['a'])).toEqual({ kind: 'WINNER', entryId: 'a' });
    expect(decideAfterSettle(['a', 'b'])).toEqual({ kind: 'CONTINUE' });
  });
});
