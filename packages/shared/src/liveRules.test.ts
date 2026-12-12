import { describe, expect, it } from 'vitest';
import {
  computeAttentionReasons,
  computeCanFinish,
  computeReadiness,
  computeRoundBlockers,
  computeTournamentBlockers,
  isInPlayInRound,
  type AttentionMatchInput,
  type BlockerMatchInput,
  type ReadinessInput,
} from './liveRules';

const NOW = new Date('2027-03-10T12:00:00.000Z');
const at = (min: number) => new Date(NOW.getTime() + min * 60_000);

const mkMatch = (over: Partial<BlockerMatchInput> = {}): BlockerMatchInput => ({
  id: 'm1',
  status: 'SCHEDULED',
  startsAt: at(60),
  winner: null,
  homeScore: null,
  awayScore: null,
  providerStatus: null,
  providerWinner: null,
  providerHomeScore: null,
  providerAwayScore: null,
  ...over,
});

describe('computeAttentionReasons', () => {
  const ctx = {
    round: { status: 'LOCKED' as const, needsAdminDecision: false },
    tournamentStatus: 'RUNNING' as const,
  };
  it('RESULT_OVERDUE — граница ровно 180 минут включительно', () => {
    expect(computeAttentionReasons(mkMatch({ startsAt: at(-180) }), ctx, NOW)).toEqual([
      'RESULT_OVERDUE',
    ]);
    expect(computeAttentionReasons(mkMatch({ startsAt: at(-179) }), ctx, NOW)).toEqual([]);
    expect(
      computeAttentionReasons(mkMatch({ status: 'FINISHED', startsAt: at(-500) }), ctx, NOW),
    ).toEqual([]);
  });
  it('PROVIDER_POSTPONED не для FINISHED/CANCELLED', () => {
    const m = mkMatch({ providerStatus: 'SUSPENDED' });
    expect(computeAttentionReasons(m, ctx, NOW)).toEqual(['PROVIDER_POSTPONED']);
    expect(computeAttentionReasons({ ...m, status: 'CANCELLED' }, ctx, NOW)).toContain(
      'CANCELLED_IN_ACTIVE_ROUND',
    );
    expect(computeAttentionReasons({ ...m, status: 'CANCELLED' }, ctx, NOW)).not.toContain(
      'PROVIDER_POSTPONED',
    );
  });
  it('PROVIDER_MISMATCH: финал провайдера vs матч; отмена провайдера', () => {
    const fin: Partial<AttentionMatchInput> = {
      providerStatus: 'FINISHED',
      providerWinner: 'HOME',
    };
    expect(computeAttentionReasons(mkMatch(fin), ctx, NOW)).toContain('PROVIDER_MISMATCH');
    expect(
      computeAttentionReasons(mkMatch({ ...fin, status: 'FINISHED', winner: 'HOME' }), ctx, NOW),
    ).not.toContain('PROVIDER_MISMATCH');
    expect(
      computeAttentionReasons(mkMatch({ ...fin, status: 'FINISHED', winner: 'AWAY' }), ctx, NOW),
    ).toContain('PROVIDER_MISMATCH');
    // счёт сравнивается, только если оба известны
    expect(
      computeAttentionReasons(
        mkMatch({
          ...fin,
          status: 'FINISHED',
          winner: 'HOME',
          homeScore: 2,
          awayScore: 0,
          providerHomeScore: 1,
          providerAwayScore: 0,
        }),
        ctx,
        NOW,
      ),
    ).toContain('PROVIDER_MISMATCH');
    expect(
      computeAttentionReasons(
        mkMatch({
          ...fin,
          status: 'FINISHED',
          winner: 'HOME',
          homeScore: null,
          awayScore: null,
          providerHomeScore: 1,
          providerAwayScore: 0,
        }),
        ctx,
        NOW,
      ),
    ).not.toContain('PROVIDER_MISMATCH');
    expect(computeAttentionReasons(mkMatch({ providerStatus: 'ABANDONED' }), ctx, NOW)).toContain(
      'PROVIDER_MISMATCH',
    );
    expect(computeAttentionReasons(mkMatch({ providerStatus: 'AWARDED' }), ctx, NOW)).toContain(
      'PROVIDER_MISMATCH',
    );
    expect(
      computeAttentionReasons(
        mkMatch({
          providerStatus: 'AWARDED',
          providerWinner: 'HOME',
          status: 'FINISHED',
          winner: 'HOME',
        }),
        ctx,
        NOW,
      ),
    ).toEqual([]);
  });
  it('CANCELLED_IN_ACTIVE_ROUND и ROUND_NEEDS_DECISION только для активного раунда', () => {
    const paused = {
      round: { status: 'LOCKED' as const, needsAdminDecision: true },
      tournamentStatus: 'RUNNING' as const,
    };
    expect(computeAttentionReasons(mkMatch({ status: 'CANCELLED' }), paused, NOW)).toEqual([
      'CANCELLED_IN_ACTIVE_ROUND',
      'ROUND_NEEDS_DECISION',
    ]);
    const settled = {
      round: { status: 'SETTLED' as const, needsAdminDecision: false },
      tournamentStatus: 'RUNNING' as const,
    };
    expect(computeAttentionReasons(mkMatch({ status: 'CANCELLED' }), settled, NOW)).toEqual([]);
    expect(
      computeAttentionReasons(
        mkMatch({ status: 'CANCELLED' }),
        { round: ctx.round, tournamentStatus: 'FINISHED' },
        NOW,
      ),
    ).toEqual([]);
    expect(
      computeAttentionReasons(
        mkMatch({ status: 'CANCELLED' }),
        { round: null, tournamentStatus: null },
        NOW,
      ),
    ).toEqual([]);
  });
});

describe('isInPlayInRound', () => {
  it('ALIVE/WINNER всегда; ELIMINATED — если выбыл не раньше раунда; бан без раунда — нигде', () => {
    expect(isInPlayInRound({ status: 'ALIVE', eliminatedInRound: null }, 3)).toBe(true);
    expect(isInPlayInRound({ status: 'WINNER', eliminatedInRound: null }, 3)).toBe(true);
    expect(isInPlayInRound({ status: 'ELIMINATED', eliminatedInRound: 2 }, 2)).toBe(true);
    expect(isInPlayInRound({ status: 'ELIMINATED', eliminatedInRound: 2 }, 3)).toBe(false);
    expect(isInPlayInRound({ status: 'ELIMINATED', eliminatedInRound: null }, 1)).toBe(false);
  });
});

describe('computeRoundBlockers', () => {
  const lockedRound = (matches: BlockerMatchInput[], over = {}) => ({
    status: 'LOCKED' as const,
    lockAt: at(-120),
    needsAdminDecision: false,
    matches,
    ...over,
  });
  const codes = (b: { code: string }[]) => b.map((x) => x.code);

  it('PENDING до lockAt без паузы — пусто; после lockAt — LOCK_PENDING', () => {
    const r = {
      status: 'PENDING' as const,
      lockAt: at(30),
      needsAdminDecision: false,
      matches: [mkMatch()],
    };
    expect(computeRoundBlockers(r, 'RUNNING', NOW)).toEqual([]);
    expect(codes(computeRoundBlockers({ ...r, lockAt: at(0) }, 'RUNNING', NOW))).toEqual([
      'LOCK_PENDING',
    ]);
  });
  it('пауза не показывает LOCK_PENDING, но показывает причину', () => {
    const r = {
      status: 'PENDING' as const,
      lockAt: at(-1),
      needsAdminDecision: true,
      matches: [mkMatch({ status: 'CANCELLED' })],
    };
    expect(codes(computeRoundBlockers(r, 'OPEN', NOW))).toEqual(['ON_HOLD_ALL_CANCELLED']);
    const r2 = { ...r, matches: [mkMatch()] };
    expect(codes(computeRoundBlockers(r2, 'OPEN', NOW))).toEqual(['ON_HOLD_MATCH_MOVED']);
  });
  it('матчи LOCKED-раунда: NOT_STARTED → IN_PROGRESS → RESULT_OVERDUE; POSTPONED заменяет остальные', () => {
    const r = lockedRound([
      mkMatch({ id: 'a', startsAt: at(10) }),
      mkMatch({ id: 'b', startsAt: at(-10) }),
      mkMatch({ id: 'c', status: 'LIVE', startsAt: at(-20) }),
      mkMatch({ id: 'd', startsAt: at(-200) }),
      mkMatch({ id: 'e', startsAt: at(-10), providerStatus: 'POSTPONED' }),
      mkMatch({ id: 'f', status: 'FINISHED', startsAt: at(-300) }),
      mkMatch({ id: 'g', status: 'CANCELLED', startsAt: at(-300) }),
    ]);
    expect(computeRoundBlockers(r, 'RUNNING', NOW)).toEqual([
      { code: 'MATCH_RESULT_OVERDUE', matchId: 'd' },
      { code: 'MATCH_IN_PROGRESS', matchId: 'c' },
      { code: 'MATCH_IN_PROGRESS', matchId: 'b' },
      { code: 'MATCH_PROVIDER_POSTPONED', matchId: 'e' },
      { code: 'MATCH_NOT_STARTED', matchId: 'a' },
    ]);
  });
  it('SETTLE_PENDING: все не отменённые FINISHED; отменённые не мешают', () => {
    const r = lockedRound([
      mkMatch({ id: 'a', status: 'FINISHED' }),
      mkMatch({ id: 'b', status: 'CANCELLED' }),
    ]);
    expect(computeRoundBlockers(r, 'RUNNING', NOW)).toEqual([
      { code: 'SETTLE_PENDING', matchId: null },
    ]);
    // пауза: SETTLE_PENDING нет
    expect(codes(computeRoundBlockers({ ...r, needsAdminDecision: true }, 'RUNNING', NOW))).toEqual(
      ['ON_HOLD_MATCH_MOVED'],
    );
  });
  it('DRAFT / FINISHED / SETTLED — пусто (нет ложного LOCK_PENDING)', () => {
    const r = {
      status: 'PENDING' as const,
      lockAt: at(-100),
      needsAdminDecision: false,
      matches: [mkMatch()],
    };
    expect(computeRoundBlockers(r, 'DRAFT', NOW)).toEqual([]);
    expect(computeRoundBlockers(r, 'FINISHED', NOW)).toEqual([]);
    expect(computeRoundBlockers({ ...r, status: 'SETTLED' }, 'RUNNING', NOW)).toEqual([]);
  });
});

describe('computeTournamentBlockers / computeCanFinish', () => {
  it('NO_ROUNDS для OPEN/RUNNING; NO_OPEN_ROUNDS только RUNNING и alive ≥ 2', () => {
    expect(computeTournamentBlockers({ status: 'OPEN', aliveCount: 0, rounds: [] })).toEqual([
      { code: 'NO_ROUNDS' },
    ]);
    expect(computeTournamentBlockers({ status: 'DRAFT', aliveCount: 0, rounds: [] })).toEqual([]);
    expect(
      computeTournamentBlockers({
        status: 'RUNNING',
        aliveCount: 2,
        rounds: [{ status: 'SETTLED' }],
      }),
    ).toEqual([{ code: 'NO_OPEN_ROUNDS' }]);
    expect(
      computeTournamentBlockers({
        status: 'RUNNING',
        aliveCount: 1,
        rounds: [{ status: 'SETTLED' }],
      }),
    ).toEqual([]);
    expect(
      computeTournamentBlockers({
        status: 'RUNNING',
        aliveCount: 3,
        rounds: [{ status: 'PENDING' }],
      }),
    ).toEqual([]);
  });
  it('canFinish: RUNNING и нет LOCKED без паузы', () => {
    expect(computeCanFinish('RUNNING', [{ status: 'PENDING', needsAdminDecision: false }])).toBe(
      true,
    );
    expect(computeCanFinish('RUNNING', [{ status: 'LOCKED', needsAdminDecision: false }])).toBe(
      false,
    );
    expect(computeCanFinish('RUNNING', [{ status: 'LOCKED', needsAdminDecision: true }])).toBe(
      true,
    );
    expect(computeCanFinish('OPEN', [])).toBe(false);
  });
});

describe('computeReadiness', () => {
  const base = (over: Partial<ReadinessInput> = {}): ReadinessInput => ({
    sport: 'FOOTBALL',
    prizePool: '100.00',
    endAt: at(60 * 24 * 10),
    rounds: [
      {
        id: 'r1',
        index: 1,
        lockAt: at(120),
        needsAdminDecision: false,
        matches: [{ id: 'm1', sport: 'FOOTBALL', status: 'SCHEDULED', startsAt: at(180) }],
      },
    ],
    ...over,
  });

  it('готовый турнир — без блокеров и предупреждений', () => {
    expect(computeReadiness(base(), NOW)).toEqual({ blockers: [], warnings: [] });
  });
  it('NO_ROUNDS', () => {
    expect(computeReadiness(base({ rounds: [] }), NOW).blockers).toEqual([
      { code: 'NO_ROUNDS', roundId: null, matchId: null },
    ]);
  });
  it('ROUND_NO_MATCHES, ROUND_LOCK_IN_PAST (граница lockAt = now), ROUND_ON_HOLD', () => {
    const r = computeReadiness(
      base({
        rounds: [{ id: 'r1', index: 1, lockAt: at(0), needsAdminDecision: true, matches: [] }],
      }),
      NOW,
    );
    expect(r.blockers.map((b) => b.code)).toEqual([
      'ROUND_NO_MATCHES',
      'ROUND_LOCK_IN_PAST',
      'ROUND_ON_HOLD',
    ]);
  });
  it('ROUND_LOCK_AFTER_KICKOFF не для отменённого матча; NOT_PREDICTABLE и SPORT_MISMATCH', () => {
    const r = computeReadiness(
      base({
        rounds: [
          {
            id: 'r1',
            index: 1,
            lockAt: at(120),
            needsAdminDecision: false,
            matches: [
              { id: 'early', sport: 'FOOTBALL', status: 'SCHEDULED', startsAt: at(100) },
              { id: 'cancelled', sport: 'FOOTBALL', status: 'CANCELLED', startsAt: at(110) },
              { id: 'live', sport: 'FOOTBALL', status: 'LIVE', startsAt: at(200) },
              { id: 'basket', sport: 'BASKETBALL', status: 'SCHEDULED', startsAt: at(300) },
            ],
          },
        ],
      }),
      NOW,
    );
    expect(r.blockers).toEqual([
      { code: 'ROUND_LOCK_AFTER_KICKOFF', roundId: 'r1', matchId: 'early' },
      { code: 'ROUND_MATCH_NOT_PREDICTABLE', roundId: 'r1', matchId: 'cancelled' },
      { code: 'ROUND_MATCH_NOT_PREDICTABLE', roundId: 'r1', matchId: 'live' },
      { code: 'ROUND_SPORT_MISMATCH', roundId: 'r1', matchId: 'basket' },
    ]);
  });
  it('startsAt <= now — NOT_PREDICTABLE', () => {
    const r = computeReadiness(
      base({
        rounds: [
          {
            id: 'r1',
            index: 1,
            lockAt: at(-10),
            needsAdminDecision: false,
            matches: [{ id: 'm', sport: 'FOOTBALL', status: 'SCHEDULED', startsAt: at(0) }],
          },
        ],
      }),
      NOW,
    );
    expect(r.blockers.map((b) => b.code)).toEqual([
      'ROUND_LOCK_IN_PAST',
      'ROUND_MATCH_NOT_PREDICTABLE',
    ]);
  });
  it('предупреждения: PRIZE_POOL_ZERO, END_BEFORE_LAST_MATCH, ROUND_ORDER, FIRST_LOCK_SOON (границы)', () => {
    const w = computeReadiness(
      base({
        prizePool: '0.00',
        endAt: at(100),
        rounds: [
          {
            id: 'r1',
            index: 1,
            lockAt: at(59),
            needsAdminDecision: false,
            matches: [{ id: 'm1', sport: 'FOOTBALL', status: 'SCHEDULED', startsAt: at(200) }],
          },
          {
            id: 'r2',
            index: 2,
            lockAt: at(59),
            needsAdminDecision: false,
            matches: [{ id: 'm2', sport: 'FOOTBALL', status: 'SCHEDULED', startsAt: at(300) }],
          },
        ],
      }),
      NOW,
    ).warnings;
    expect(w).toEqual([
      { code: 'PRIZE_POOL_ZERO', roundId: null, matchId: null },
      { code: 'END_BEFORE_LAST_MATCH', roundId: null, matchId: 'm2' },
      { code: 'ROUND_ORDER', roundId: 'r2', matchId: null },
      { code: 'FIRST_LOCK_SOON', roundId: null, matchId: null },
    ]);
    // ровно 60 минут — уже не «скоро»
    const edge = computeReadiness(
      base({
        rounds: [
          {
            id: 'r1',
            index: 1,
            lockAt: at(60),
            needsAdminDecision: false,
            matches: [{ id: 'm1', sport: 'FOOTBALL', status: 'SCHEDULED', startsAt: at(200) }],
          },
        ],
      }),
      NOW,
    );
    expect(edge.warnings).toEqual([]);
  });
  it('раунды обрабатываются по index ↑ независимо от порядка во входе', () => {
    const mk = (id: string, index: number) => ({
      id,
      index,
      lockAt: at(120 + index),
      needsAdminDecision: false,
      matches: [],
    });
    const r = computeReadiness(base({ rounds: [mk('b', 2), mk('a', 1)] }), NOW);
    expect(r.blockers.map((b) => b.roundId)).toEqual(['a', 'b']);
  });
});
