import { describe, expect, it } from 'vitest';
import {
  arePicksOpen,
  arePicksRevealed,
  computeHoldReason,
  computeMyMatchOutcome,
  computeMyRoundResult,
  computeRoundPhase,
  roundBlockersApply,
  gridMatchSchema,
  roundPicksResponseSchema,
  roundPicksRowSchema,
  tournamentGridResponseSchema,
} from './live';
import { ERROR_CODES, ERROR_HTTP_STATUS } from '../errors';
import { parseAuditMeta } from '../auditMeta';

const now = new Date('2027-03-10T12:00:00.000Z');
const lockFuture = new Date('2027-03-10T14:00:00.000Z');
const lockPast = new Date('2027-03-10T11:00:00.000Z');

describe('computeRoundPhase (SPEC §11.2 п.3)', () => {
  it('OPEN / CLOSED / ON_HOLD / SETTLED', () => {
    expect(
      computeRoundPhase(
        {
          status: 'PENDING',
          lockAt: lockFuture,
          needsAdminDecision: false,
          tournamentStatus: 'RUNNING',
        },
        now,
      ),
    ).toBe('OPEN');
    // граница: now === lockAt — приём закрыт
    expect(
      computeRoundPhase(
        { status: 'PENDING', lockAt: now, needsAdminDecision: false, tournamentStatus: 'RUNNING' },
        now,
      ),
    ).toBe('CLOSED');
    expect(
      computeRoundPhase(
        {
          status: 'PENDING',
          lockAt: lockPast,
          needsAdminDecision: false,
          tournamentStatus: 'RUNNING',
        },
        now,
      ),
    ).toBe('CLOSED');
    expect(
      computeRoundPhase(
        {
          status: 'LOCKED',
          lockAt: lockPast,
          needsAdminDecision: false,
          tournamentStatus: 'RUNNING',
        },
        now,
      ),
    ).toBe('CLOSED');
    expect(
      computeRoundPhase(
        {
          status: 'PENDING',
          lockAt: lockFuture,
          needsAdminDecision: true,
          tournamentStatus: 'RUNNING',
        },
        now,
      ),
    ).toBe('ON_HOLD');
    expect(
      computeRoundPhase(
        {
          status: 'LOCKED',
          lockAt: lockPast,
          needsAdminDecision: true,
          tournamentStatus: 'RUNNING',
        },
        now,
      ),
    ).toBe('ON_HOLD');
    expect(
      computeRoundPhase(
        {
          status: 'SETTLED',
          lockAt: lockPast,
          needsAdminDecision: false,
          tournamentStatus: 'RUNNING',
        },
        now,
      ),
    ).toBe('SETTLED');
  });

  it('приём: по Clock и статусу, пауза его не закрывает', () => {
    expect(
      arePicksOpen(
        {
          status: 'PENDING',
          lockAt: lockFuture,
          needsAdminDecision: true,
          tournamentStatus: 'RUNNING',
        },
        now,
      ),
    ).toBe(true);
    expect(
      arePicksOpen(
        { status: 'PENDING', lockAt: now, needsAdminDecision: false, tournamentStatus: 'RUNNING' },
        now,
      ),
    ).toBe(false);
    expect(
      arePicksOpen(
        {
          status: 'LOCKED',
          lockAt: lockFuture,
          needsAdminDecision: false,
          tournamentStatus: 'RUNNING',
        },
        now,
      ),
    ).toBe(false);
  });

  it('раскрытие пиков: now >= lockAt и не на паузе (перенос в будущее снова скрывает)', () => {
    expect(
      arePicksRevealed(
        { status: 'PENDING', lockAt: now, needsAdminDecision: false, tournamentStatus: 'RUNNING' },
        now,
      ),
    ).toBe(true);
    expect(
      arePicksRevealed(
        {
          status: 'PENDING',
          lockAt: lockFuture,
          needsAdminDecision: false,
          tournamentStatus: 'RUNNING',
        },
        now,
      ),
    ).toBe(false);
    expect(
      arePicksRevealed(
        {
          status: 'LOCKED',
          lockAt: lockPast,
          needsAdminDecision: true,
          tournamentStatus: 'RUNNING',
        },
        now,
      ),
    ).toBe(false);
  });

  it('причина паузы', () => {
    expect(computeHoldReason(false, ['CANCELLED'])).toBeNull();
    expect(computeHoldReason(true, ['CANCELLED', 'CANCELLED'])).toBe('ALL_CANCELLED');
    expect(computeHoldReason(true, ['CANCELLED', 'SCHEDULED'])).toBe('MATCH_MOVED');
  });
});

const match = {
  id: 'm1',
  sport: 'FOOTBALL',
  status: 'SCHEDULED',
  startsAt: '2027-03-10T15:00:00.000Z',
  originalStartsAt: null,
  league: 'Seed League',
  competition: null,
  stage: null,
  venue: null,
  home: 'A',
  away: 'B',
  homeLogoUrl: null,
  awayLogoUrl: null,
  homeScore: null,
  awayScore: null,
  winner: null,
  picks: { revealed: false, total: 0, HOME: null, DRAW: null, AWAY: null },
};

describe('схемы сетки и пиков', () => {
  it('распределение скрыто до раскрытия', () => {
    expect(gridMatchSchema.safeParse(match).success).toBe(true);
    expect(
      gridMatchSchema.safeParse({
        ...match,
        picks: { revealed: false, total: 2, HOME: 2, DRAW: 0, AWAY: 0 },
      }).success,
    ).toBe(false);
    expect(
      gridMatchSchema.safeParse({
        ...match,
        picks: { revealed: true, total: 2, HOME: 2, DRAW: 0, AWAY: 0 },
      }).success,
    ).toBe(true);
  });

  it('служебные поля и PII отклоняются (strict)', () => {
    expect(gridMatchSchema.safeParse({ ...match, overriddenBy: 'x' }).success).toBe(false);
    expect(
      roundPicksRowSchema.safeParse({
        publicName: 'A',
        isMe: false,
        result: 'SURVIVED',
        picks: [],
        userId: 'u',
      }).success,
    ).toBe(false);
  });

  it('до раскрытия список пиков пуст', () => {
    const base = { roundId: 'r', revealAt: '2027-03-10T14:00:00.000Z', nextCursor: null };
    expect(
      roundPicksResponseSchema.safeParse({ ...base, revealed: false, items: [] }).success,
    ).toBe(true);
    expect(
      roundPicksResponseSchema.safeParse({
        ...base,
        revealed: false,
        items: [{ publicName: 'A', isMe: false, result: 'PENDING', picks: [] }],
      }).success,
    ).toBe(false);
  });

  it('снимок сетки', () => {
    const grid = {
      serverNow: '2027-03-10T12:00:00.000Z',
      tournament: {
        id: 't',
        slug: 't',
        name: 'T',
        sport: 'FOOTBALL',
        status: 'RUNNING',
        prizePool: '50.00',
        asset: 'USDT',
        aliveCount: 2,
        totalCount: 2,
        currentRoundId: 'r2',
        winners: [],
      },
      rounds: [
        {
          id: 'r2',
          index: 2,
          status: 'PENDING',
          phase: 'OPEN',
          holdReason: null,
          lockAt: '2027-03-10T14:00:00.000Z',
          postponedAt: null,
          picksOpen: true,
          picksRevealed: false,
          matches: [match],
          survivedCount: null,
          eliminatedCount: null,
          bannedCount: null,
        },
      ],
      my: null,
    };
    expect(tournamentGridResponseSchema.safeParse(grid).success).toBe(true);
    expect(
      tournamentGridResponseSchema.safeParse({
        ...grid,
        tournament: { ...grid.tournament, status: 'DRAFT' },
      }).success,
    ).toBe(false);
  });
});

describe('коды и аудит GGG-164', () => {
  it('TOURNAMENT_NOT_READY — 409', () => {
    expect(ERROR_CODES.TOURNAMENT_NOT_READY).toBe('TOURNAMENT_NOT_READY');
    expect(ERROR_HTTP_STATUS.TOURNAMENT_NOT_READY).toBe(409);
  });

  it('ROUND_DELETE и публикация в TOURNAMENT_STATUS', () => {
    expect(() =>
      parseAuditMeta('ROUND_DELETE', {
        index: 2,
        lockAt: '2027-03-10T14:00:00.000Z',
        matchIds: ['m1'],
        reindexed: [{ roundId: 'r3', from: 3, to: 2 }],
      }),
    ).not.toThrow();
    expect(() =>
      parseAuditMeta('TOURNAMENT_STATUS', { from: 'DRAFT', to: 'OPEN', via: 'publish' }),
    ).not.toThrow();
    expect(() =>
      parseAuditMeta('TOURNAMENT_STATUS', { from: 'DRAFT', to: 'OPEN', via: 'other' }),
    ).toThrow();
  });
});

describe('computeMyRoundResult (SPEC §11.2 п.5)', () => {
  const e = (
    status: 'ALIVE' | 'ELIMINATED' | 'WINNER',
    eliminatedInRound: number | null = null,
    eliminationReason: 'ROUND' | 'BAN' | null = null,
  ) => ({ status, eliminatedInRound, eliminationReason });
  const r = (index: number, status: 'PENDING' | 'LOCKED' | 'SETTLED') => ({ index, status });
  it('ALIVE: SURVIVED у SETTLED, PENDING у прочих', () => {
    expect(
      computeMyRoundResult({ entry: e('ALIVE'), round: r(1, 'SETTLED'), lastSettledIndex: 1 }),
    ).toBe('SURVIVED');
    expect(
      computeMyRoundResult({ entry: e('ALIVE'), round: r(2, 'LOCKED'), lastSettledIndex: 1 }),
    ).toBe('PENDING');
  });
  it('ELIMINATED: раньше — OUT, в раунде — ELIMINATED/BANNED, позже — SURVIVED', () => {
    expect(
      computeMyRoundResult({
        entry: e('ELIMINATED', 1, 'ROUND'),
        round: r(2, 'PENDING'),
        lastSettledIndex: 1,
      }),
    ).toBe('OUT');
    expect(
      computeMyRoundResult({
        entry: e('ELIMINATED', 2, 'ROUND'),
        round: r(2, 'SETTLED'),
        lastSettledIndex: 2,
      }),
    ).toBe('ELIMINATED');
    expect(
      computeMyRoundResult({
        entry: e('ELIMINATED', 2, 'BAN'),
        round: r(2, 'PENDING'),
        lastSettledIndex: 1,
      }),
    ).toBe('BANNED');
    expect(
      computeMyRoundResult({
        entry: e('ELIMINATED', 2, 'ROUND'),
        round: r(1, 'SETTLED'),
        lastSettledIndex: 2,
      }),
    ).toBe('SURVIVED');
    expect(
      computeMyRoundResult({
        entry: e('ELIMINATED', null, 'BAN'),
        round: r(1, 'SETTLED'),
        lastSettledIndex: 1,
      }),
    ).toBe('OUT');
  });
  it('WINNER: WON в последнем SETTLED, SURVIVED в прочих SETTLED, OUT в не рассчитанных', () => {
    expect(
      computeMyRoundResult({ entry: e('WINNER'), round: r(2, 'SETTLED'), lastSettledIndex: 2 }),
    ).toBe('WON');
    expect(
      computeMyRoundResult({ entry: e('WINNER'), round: r(1, 'SETTLED'), lastSettledIndex: 2 }),
    ).toBe('SURVIVED');
    expect(
      computeMyRoundResult({ entry: e('WINNER'), round: r(3, 'PENDING'), lastSettledIndex: 2 }),
    ).toBe('OUT');
  });
});

describe('computeMyMatchOutcome (SPEC §11.2 п.4)', () => {
  const m = (
    status: 'SCHEDULED' | 'LIVE' | 'FINISHED' | 'CANCELLED',
    winner: 'HOME' | 'DRAW' | 'AWAY' | null = null,
  ) => ({ status, winner });
  it('ветки исхода', () => {
    expect(
      computeMyMatchOutcome({
        roundResult: 'OUT',
        picksOpen: false,
        match: m('FINISHED', 'HOME'),
        pick: 'HOME',
      }),
    ).toBe('NOT_IN_PLAY');
    expect(
      computeMyMatchOutcome({
        roundResult: 'PENDING',
        picksOpen: false,
        match: m('CANCELLED'),
        pick: null,
      }),
    ).toBe('VOID');
    expect(
      computeMyMatchOutcome({
        roundResult: 'SURVIVED',
        picksOpen: false,
        match: m('FINISHED', 'DRAW'),
        pick: 'DRAW',
      }),
    ).toBe('CORRECT');
    expect(
      computeMyMatchOutcome({
        roundResult: 'ELIMINATED',
        picksOpen: false,
        match: m('FINISHED', 'DRAW'),
        pick: 'HOME',
      }),
    ).toBe('WRONG');
    expect(
      computeMyMatchOutcome({
        roundResult: 'PENDING',
        picksOpen: false,
        match: m('LIVE'),
        pick: 'HOME',
      }),
    ).toBe('PENDING');
    expect(
      computeMyMatchOutcome({
        roundResult: 'PENDING',
        picksOpen: true,
        match: m('SCHEDULED'),
        pick: null,
      }),
    ).toBe('OPEN');
    expect(
      computeMyMatchOutcome({
        roundResult: 'ELIMINATED',
        picksOpen: false,
        match: m('FINISHED', 'HOME'),
        pick: null,
      }),
    ).toBe('MISSED');
    expect(
      computeMyMatchOutcome({
        roundResult: 'BANNED',
        picksOpen: false,
        match: m('SCHEDULED'),
        pick: null,
      }),
    ).toBe('NOT_IN_PLAY');
  });
});

describe('статус турнира в фазе и блокерах (ревью GGG-175)', () => {
  const now = new Date('2027-03-10T12:00:00.000Z');
  const future = new Date('2027-03-11T12:00:00.000Z');
  const r = { status: 'PENDING' as const, lockAt: future, needsAdminDecision: false };
  it('FINISHED: не рассчитанный раунд — CLOSED, приём закрыт, пики раскрыты', () => {
    expect(computeRoundPhase({ ...r, tournamentStatus: 'FINISHED' }, now)).toBe('CLOSED');
    expect(arePicksOpen({ ...r, tournamentStatus: 'FINISHED' }, now)).toBe(false);
    expect(arePicksRevealed({ ...r, tournamentStatus: 'FINISHED' }, now)).toBe(true);
    expect(computeRoundPhase({ ...r, status: 'SETTLED', tournamentStatus: 'FINISHED' }, now)).toBe(
      'SETTLED',
    );
  });
  it('блокеры раунда — только OPEN/RUNNING', () => {
    expect(roundBlockersApply('DRAFT')).toBe(false);
    expect(roundBlockersApply('OPEN')).toBe(true);
    expect(roundBlockersApply('RUNNING')).toBe(true);
    expect(roundBlockersApply('FINISHED')).toBe(false);
  });
});
