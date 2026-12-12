import { describe, expect, it } from 'vitest';
import { assembleProgress, type ProgressSource, type ProgressSrcMatch } from './master';

const NOW = new Date('2027-03-10T12:00:00.000Z');
const at = (min: number) => new Date(NOW.getTime() + min * 60_000);

const mkMatch = (id: string, over: Partial<ProgressSrcMatch> = {}): ProgressSrcMatch => ({
  id,
  sport: 'FOOTBALL',
  league: 'L',
  home: `H${id}`,
  away: `A${id}`,
  homeLogoUrl: null,
  awayLogoUrl: null,
  startsAt: at(180),
  originalStartsAt: null,
  status: 'SCHEDULED',
  winner: null,
  homeScore: null,
  awayScore: null,
  source: 'MANUAL',
  overriddenAt: null,
  providerSyncedAt: null,
  providerStatus: null,
  providerWinner: null,
  providerHomeScore: null,
  providerAwayScore: null,
  ...over,
});

const entry = (
  id: string,
  status: 'ALIVE' | 'ELIMINATED' | 'WINNER' = 'ALIVE',
  eliminatedInRound: number | null = null,
  reason: 'ROUND' | 'BAN' | null = null,
) => ({
  id,
  status,
  eliminatedInRound,
  eliminationReason: reason,
});

function src(over: Partial<ProgressSource> = {}): ProgressSource {
  return {
    now: NOW,
    tournament: {
      id: 't1',
      slug: 't',
      name: 'T',
      sport: 'FOOTBALL',
      status: 'RUNNING',
      prizePool: '50.00',
      prizePerWinner: null,
      startAt: at(-1000),
      endAt: at(10_000),
    },
    rounds: [
      {
        id: 'r1',
        index: 1,
        status: 'SETTLED',
        lockAt: at(-900),
        postponedAt: null,
        needsAdminDecision: false,
        matches: [mkMatch('a', { status: 'FINISHED', winner: 'HOME', startsAt: at(-800) })],
      },
      {
        id: 'r2',
        index: 2,
        status: 'PENDING',
        lockAt: at(120),
        postponedAt: null,
        needsAdminDecision: false,
        matches: [mkMatch('b'), mkMatch('c', { startsAt: at(240) })],
      },
    ],
    entries: [entry('e1'), entry('e2')],
    picks: new Map([
      [
        'a',
        new Map([
          ['e1', 'HOME' as const],
          ['e2', 'HOME' as const],
        ]),
      ],
    ]),
    settlement: null,
    ...over,
  };
}

describe('assembleProgress — счётчики', () => {
  it('seed-подобное состояние: r1 прошли 2, r2 без прогнозов → picksMissing = inPlay', () => {
    const p = assembleProgress(src());
    expect(p.tournament).toMatchObject({
      aliveCount: 2,
      totalCount: 2,
      currentRoundId: 'r2',
      canFinish: true,
    });
    expect(p.blockers).toEqual([]);
    expect(p.rounds[0]!.counts).toEqual({
      inPlay: 2,
      picksComplete: 2,
      picksMissing: 0,
      survived: 2,
      eliminated: 0,
      banned: 0,
    });
    expect(p.rounds[0]!.blockers).toEqual([]);
    expect(p.rounds[1]!.counts).toEqual({
      inPlay: 2,
      picksComplete: 0,
      picksMissing: 2,
      survived: null,
      eliminated: null,
      banned: null,
    });
    expect(p.rounds[1]!.phase).toBe('OPEN');
    expect(p.rounds[1]!.blockers).toEqual([]);
  });

  it('распределение 1/X/2 админу видно до lockAt; picksComplete — на каждый не отменённый матч', () => {
    const picks = new Map<string, Map<string, 'HOME' | 'DRAW' | 'AWAY'>>([
      [
        'b',
        new Map([
          ['e1', 'HOME' as const],
          ['e2', 'AWAY' as const],
        ]),
      ],
      ['c', new Map([['e1', 'DRAW' as const]])],
    ]);
    const p = assembleProgress(src({ picks }));
    expect(p.rounds[1]!.matches[0]!.predictions).toEqual({ total: 2, HOME: 1, DRAW: 0, AWAY: 1 });
    expect(p.rounds[1]!.counts).toMatchObject({ picksComplete: 1, picksMissing: 1 });
  });

  it('отменённый матч не требует прогноза', () => {
    const s = src({
      rounds: [
        {
          id: 'r2',
          index: 1,
          status: 'PENDING',
          lockAt: at(120),
          postponedAt: null,
          needsAdminDecision: false,
          matches: [mkMatch('b'), mkMatch('c', { status: 'CANCELLED' })],
        },
      ],
      picks: new Map([
        [
          'b',
          new Map([
            ['e1', 'HOME' as const],
            ['e2', 'HOME' as const],
          ]),
        ],
      ]),
    });
    expect(assembleProgress(s).rounds[0]!.counts).toMatchObject({
      picksComplete: 2,
      picksMissing: 0,
    });
  });

  it('после расчёта: выбывшие и забаненные считаются как «в игре» в раунде; survived = inPlay − eliminated − banned', () => {
    const s = src({
      entries: [
        entry('e1'),
        entry('e2', 'ELIMINATED', 1, 'ROUND'),
        entry('e3', 'ELIMINATED', 1, 'BAN'),
        entry('e4', 'ELIMINATED', null, 'BAN'),
      ],
      picks: new Map([['a', new Map([['e1', 'HOME' as const]])]]),
    });
    const r1 = assembleProgress(s).rounds[0]!;
    expect(r1.counts).toEqual({
      inPlay: 3,
      picksComplete: 1,
      picksMissing: 2,
      survived: 1,
      eliminated: 1,
      banned: 1,
    });
  });
});

describe('assembleProgress — блокеры и фазы', () => {
  it('после lockAt и тика: LOCKED → MATCH_NOT_STARTED для каждого матча, canFinish = false', () => {
    const s = src({
      rounds: [
        {
          id: 'r2',
          index: 1,
          status: 'LOCKED',
          lockAt: at(-1),
          postponedAt: null,
          needsAdminDecision: false,
          matches: [mkMatch('b'), mkMatch('c', { startsAt: at(240) })],
        },
      ],
    });
    const p = assembleProgress(s);
    expect(p.rounds[0]!.phase).toBe('CLOSED');
    expect(p.rounds[0]!.blockers).toEqual([
      { code: 'MATCH_NOT_STARTED', matchId: 'b' },
      { code: 'MATCH_NOT_STARTED', matchId: 'c' },
    ]);
    expect(p.tournament.canFinish).toBe(false);
  });

  it('просроченный результат: MATCH_RESULT_OVERDUE и причина RESULT_OVERDUE у матча', () => {
    const s = src({
      rounds: [
        {
          id: 'r2',
          index: 1,
          status: 'LOCKED',
          lockAt: at(-500),
          postponedAt: null,
          needsAdminDecision: false,
          matches: [mkMatch('b', { startsAt: at(-181), status: 'LIVE' })],
        },
      ],
    });
    const r = assembleProgress(s).rounds[0]!;
    expect(r.blockers).toEqual([{ code: 'MATCH_RESULT_OVERDUE', matchId: 'b' }]);
    expect(r.matches[0]!.attentionReasons).toEqual(['RESULT_OVERDUE']);
  });

  it('все матчи отменены: ON_HOLD / ALL_CANCELLED и блокер; canFinish не блокируется паузой', () => {
    const s = src({
      rounds: [
        {
          id: 'r2',
          index: 1,
          status: 'LOCKED',
          lockAt: at(-1),
          postponedAt: null,
          needsAdminDecision: true,
          matches: [mkMatch('b', { status: 'CANCELLED' })],
        },
      ],
    });
    const p = assembleProgress(s);
    expect(p.rounds[0]).toMatchObject({ phase: 'ON_HOLD', holdReason: 'ALL_CANCELLED' });
    expect(p.rounds[0]!.blockers).toEqual([{ code: 'ON_HOLD_ALL_CANCELLED', matchId: null }]);
    expect(p.rounds[0]!.matches[0]!.attentionReasons).toEqual([
      'CANCELLED_IN_ACTIVE_ROUND',
      'ROUND_NEEDS_DECISION',
    ]);
    expect(p.tournament.canFinish).toBe(true);
  });

  it('SETTLE_PENDING: все завершены, раунд ещё LOCKED', () => {
    const s = src({
      rounds: [
        {
          id: 'r2',
          index: 1,
          status: 'LOCKED',
          lockAt: at(-300),
          postponedAt: null,
          needsAdminDecision: false,
          matches: [mkMatch('b', { status: 'FINISHED', winner: 'HOME', startsAt: at(-250) })],
        },
      ],
    });
    expect(assembleProgress(s).rounds[0]!.blockers).toEqual([
      { code: 'SETTLE_PENDING', matchId: null },
    ]);
  });

  it('DRAFT и FINISHED: блокеров раундов нет (нет ложного LOCK_PENDING); FINISHED нерасчитанный раунд — CLOSED', () => {
    const past = {
      id: 'r2',
      index: 1,
      status: 'PENDING' as const,
      lockAt: at(-100),
      postponedAt: null,
      needsAdminDecision: false,
      matches: [mkMatch('b')],
    };
    for (const status of ['DRAFT', 'FINISHED'] as const) {
      const s = src({
        tournament: { ...src().tournament, status },
        rounds: [past],
        entries: [],
        settlement:
          status === 'FINISHED' ? { winners: [], payoutsPending: 0, payoutsPaid: 0 } : null,
      });
      const p = assembleProgress(s);
      expect(p.rounds[0]!.blockers).toEqual([]);
      expect(p.blockers).toEqual([]);
      expect(p.rounds[0]!.phase).toBe(status === 'FINISHED' ? 'CLOSED' : 'CLOSED');
      expect(p.tournament.canFinish).toBe(false);
    }
  });

  it('блокеры турнира: NO_ROUNDS у OPEN; NO_OPEN_ROUNDS у RUNNING при 2+ живых', () => {
    const none = assembleProgress(
      src({ tournament: { ...src().tournament, status: 'OPEN' }, rounds: [] }),
    );
    expect(none.blockers).toEqual([{ code: 'NO_ROUNDS' }]);
    const idle = assembleProgress(
      src({
        rounds: [
          {
            id: 'r1',
            index: 1,
            status: 'SETTLED',
            lockAt: at(-9),
            postponedAt: null,
            needsAdminDecision: false,
            matches: [],
          },
        ],
      }),
    );
    expect(idle.blockers).toEqual([{ code: 'NO_OPEN_ROUNDS' }]);
    expect(idle.tournament.currentRoundId).toBeNull();
  });
});

describe('assembleProgress — итог турнира', () => {
  it('settlement только у FINISHED; winnersWithoutWallet; ничего не меняет и не раскрывает id', () => {
    const s = src({
      tournament: { ...src().tournament, status: 'FINISHED', prizePerWinner: '25.00' },
      settlement: {
        winners: [
          { publicName: 'SeedGamma', walletSet: true, payoutStatus: 'PENDING' },
          { publicName: 'Player-abc123', walletSet: false, payoutStatus: null },
        ],
        payoutsPending: 1,
        payoutsPaid: 0,
      },
    });
    const p = assembleProgress(s);
    expect(p.settlement).toEqual({
      winners: [
        { publicName: 'SeedGamma', walletSet: true, payoutStatus: 'PENDING' },
        { publicName: 'Player-abc123', walletSet: false, payoutStatus: null },
      ],
      prizePerWinner: '25.00',
      asset: 'USDT',
      payoutsPending: 1,
      payoutsPaid: 0,
      winnersWithoutWallet: 1,
    });
    expect(assembleProgress(src()).settlement).toBeNull();
    expect(JSON.stringify(p)).not.toMatch(/email|userId|entryId|walletAddress/);
  });
});
