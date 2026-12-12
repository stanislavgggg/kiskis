import { describe, expect, it } from 'vitest';
import {
  ATTENTION_RESULT_OVERDUE_MINUTES,
  computeAttentionReasons,
  type AttentionInput,
} from './competitions';
import { loadConfig, loadProviderQuotaConfig } from './config';
import {
  adminMatchBulkSchema,
  adminMatchesDaysQuerySchema,
  adminMatchesQuerySchema,
  adminRoundCreateSchema,
} from './schemas';
import { adminMatchCreateSchema } from './schemas';

const NOW = new Date('2027-03-10T12:00:00Z');
const min = (m: number) => new Date(NOW.getTime() + m * 60_000);

const base = (over: Partial<AttentionInput> = {}): AttentionInput => ({
  status: 'SCHEDULED',
  startsAt: min(60),
  winner: null,
  homeScore: null,
  awayScore: null,
  providerStatus: null,
  providerWinner: null,
  providerHomeScore: null,
  providerAwayScore: null,
  round: null,
  ...over,
});
const round = (over: Partial<NonNullable<AttentionInput['round']>> = {}) => ({
  status: 'PENDING' as const,
  needsAdminDecision: false,
  tournamentStatus: 'RUNNING' as const,
  ...over,
});
const reasons = (m: Partial<AttentionInput>) => computeAttentionReasons(base(m), NOW);

describe('attention: RESULT_OVERDUE', () => {
  it('граница ровно ATTENTION_RESULT_OVERDUE_MINUTES (180) — в очереди, на минуту меньше — нет', () => {
    expect(ATTENTION_RESULT_OVERDUE_MINUTES).toBe(180);
    expect(reasons({ startsAt: min(-180) })).toEqual(['RESULT_OVERDUE']);
    expect(reasons({ startsAt: min(-179) })).toEqual([]);
    expect(reasons({ status: 'LIVE', startsAt: min(-181) })).toEqual(['RESULT_OVERDUE']);
  });
  it('FINISHED и CANCELLED не просрочены', () => {
    expect(reasons({ status: 'FINISHED', winner: 'HOME', startsAt: min(-600) })).toEqual([]);
    expect(reasons({ status: 'CANCELLED', startsAt: min(-600) })).toEqual([]);
  });
});

describe('attention: PROVIDER_POSTPONED', () => {
  it.each(['POSTPONED', 'SUSPENDED'])('%s и матч не завершён', (providerStatus) => {
    expect(reasons({ providerStatus })).toEqual(['PROVIDER_POSTPONED']);
    expect(reasons({ providerStatus, status: 'CANCELLED' })).not.toContain('PROVIDER_POSTPONED');
    expect(reasons({ providerStatus, status: 'FINISHED', winner: 'HOME' })).toEqual([]);
  });
});

describe('attention: PROVIDER_MISMATCH', () => {
  const fin = (over: Partial<AttentionInput> = {}) =>
    base({
      status: 'FINISHED',
      winner: 'HOME',
      homeScore: 2,
      awayScore: 0,
      providerStatus: 'FINISHED',
      providerWinner: 'HOME',
      providerHomeScore: 2,
      providerAwayScore: 0,
      ...over,
    });
  it('совпадает — нет причины', () => {
    expect(computeAttentionReasons(fin(), NOW)).toEqual([]);
  });
  it('другой победитель / не завершён / другой счёт — есть', () => {
    expect(computeAttentionReasons(fin({ winner: 'AWAY' }), NOW)).toEqual(['PROVIDER_MISMATCH']);
    expect(
      computeAttentionReasons(fin({ status: 'LIVE', winner: null, startsAt: min(-10) }), NOW),
    ).toEqual(['PROVIDER_MISMATCH']);
    expect(computeAttentionReasons(fin({ homeScore: 1 }), NOW)).toEqual(['PROVIDER_MISMATCH']);
  });
  it('счёт сравнивается только если известен с обеих сторон', () => {
    expect(computeAttentionReasons(fin({ homeScore: null, awayScore: null }), NOW)).toEqual([]);
    expect(computeAttentionReasons(fin({ providerHomeScore: null }), NOW)).toEqual([]);
  });
  it('провайдер FINISHED без winner — не расхождение', () => {
    expect(computeAttentionReasons(fin({ providerWinner: null, winner: 'AWAY' }), NOW)).toEqual([]);
  });
  it.each([
    ['CANCELLED', null],
    ['ABANDONED', null],
    ['AWARDED', null],
  ])('%s без результата, а матч не CANCELLED — расхождение', (providerStatus, providerWinner) => {
    expect(reasons({ providerStatus, providerWinner })).toEqual(['PROVIDER_MISMATCH']);
    expect(reasons({ providerStatus, providerWinner, status: 'CANCELLED' })).toEqual([]);
  });
  it('AWARDED с результатом — не (б)', () => {
    expect(reasons({ providerStatus: 'AWARDED', providerWinner: 'HOME' })).toEqual([]);
  });
});

describe('attention: раунды', () => {
  it('CANCELLED_IN_ACTIVE_ROUND: раунд PENDING/LOCKED, турнир OPEN/RUNNING', () => {
    const c = (r: ReturnType<typeof round>) => reasons({ status: 'CANCELLED', round: r });
    expect(c(round())).toEqual(['CANCELLED_IN_ACTIVE_ROUND']);
    expect(c(round({ status: 'LOCKED', tournamentStatus: 'OPEN' }))).toEqual([
      'CANCELLED_IN_ACTIVE_ROUND',
    ]);
    expect(c(round({ status: 'SETTLED' }))).toEqual([]);
    expect(c(round({ tournamentStatus: 'FINISHED' }))).toEqual([]);
    expect(c(round({ tournamentStatus: 'DRAFT' }))).toEqual([]);
    expect(reasons({ status: 'CANCELLED' })).toEqual([]);
  });
  it('ROUND_NEEDS_DECISION: раунд PENDING/LOCKED с needsAdminDecision', () => {
    expect(reasons({ round: round({ needsAdminDecision: true }) })).toEqual([
      'ROUND_NEEDS_DECISION',
    ]);
    expect(reasons({ round: round({ needsAdminDecision: true, status: 'SETTLED' }) })).toEqual([]);
    expect(reasons({ status: 'CANCELLED', round: round({ needsAdminDecision: true }) })).toEqual([
      'CANCELLED_IN_ACTIVE_ROUND',
      'ROUND_NEEDS_DECISION',
    ]);
  });
});

describe('конфиг квоты (fail-fast)', () => {
  const env = { APP_ENV: 'preview', DATABASE_URL: 'x', REDIS_URL: 'y' };
  it('дефолты 100 / 20', () => {
    expect(loadProviderQuotaConfig({})).toEqual({ budget: 100, reserve: 20 });
    const c = loadConfig(env);
    expect([c.API_SPORTS_DAILY_BUDGET, c.API_SPORTS_QUOTA_RESERVE]).toEqual([100, 20]);
    expect(loadConfig({ ...env, API_SPORTS_DAILY_BUDGET: '' }).API_SPORTS_DAILY_BUDGET).toBe(100);
  });
  it('резерв >= бюджета — loadConfig бросает', () => {
    expect(() =>
      loadConfig({ ...env, API_SPORTS_DAILY_BUDGET: '10', API_SPORTS_QUOTA_RESERVE: '10' }),
    ).toThrow(/RESERVE/);
    expect(() =>
      loadProviderQuotaConfig({ API_SPORTS_DAILY_BUDGET: '5', API_SPORTS_QUOTA_RESERVE: '9' }),
    ).toThrow();
    expect(
      loadProviderQuotaConfig({ API_SPORTS_DAILY_BUDGET: '5', API_SPORTS_QUOTA_RESERVE: '4' }),
    ).toEqual({ budget: 5, reserve: 4 });
  });
  it('бюджет < 1 или не число — бросает', () => {
    expect(() => loadConfig({ ...env, API_SPORTS_DAILY_BUDGET: '0' })).toThrow();
    expect(() => loadConfig({ ...env, API_SPORTS_DAILY_BUDGET: 'abc' })).toThrow();
  });
});

describe('Zod-схемы Match Center', () => {
  it('список: date вместе с period — ошибка', () => {
    expect(adminMatchesQuerySchema.safeParse({ date: '2027-03-10', period: 'past' }).success).toBe(
      false,
    );
    expect(adminMatchesQuerySchema.safeParse({ date: '2027-03-10' }).success).toBe(true);
    expect(adminMatchesQuerySchema.safeParse({ period: 'bad' }).success).toBe(false);
  });
  it('дни: диапазон ≤ 62 дней, to >= from', () => {
    const q = (from: string, to: string) =>
      adminMatchesDaysQuerySchema.safeParse({ from, to }).success;
    expect(q('2027-03-01', '2027-04-30')).toBe(true); // 61 день
    expect(q('2027-03-01', '2027-05-01')).toBe(true); // 62 дня
    expect(q('2027-03-01', '2027-05-02')).toBe(false); // 63 дня
    expect(q('2027-03-05', '2027-03-04')).toBe(false);
  });
  it('bulk: правила reschedule / releaseOverride / размер', () => {
    const ok = (b: object) => adminMatchBulkSchema.safeParse(b).success;
    const ids = ['a', 'b'];
    expect(ok({ action: 'cancel', matchIds: ids })).toBe(true);
    expect(ok({ action: 'reschedule', matchIds: ids, shiftMinutes: 60 })).toBe(true);
    expect(ok({ action: 'reschedule', matchIds: ids, startsAt: '2027-03-10T12:00:00Z' })).toBe(
      true,
    );
    expect(ok({ action: 'reschedule', matchIds: ids })).toBe(false);
    expect(
      ok({
        action: 'reschedule',
        matchIds: ids,
        shiftMinutes: 1,
        startsAt: '2027-03-10T12:00:00Z',
      }),
    ).toBe(false);
    expect(ok({ action: 'reschedule', matchIds: ids, shiftMinutes: 0 })).toBe(false);
    expect(ok({ action: 'reschedule', matchIds: ids, shiftMinutes: 86_401 })).toBe(false);
    expect(ok({ action: 'cancel', matchIds: ids, shiftMinutes: 5 })).toBe(false);
    expect(ok({ action: 'cancel', matchIds: ids, releaseOverride: true })).toBe(false);
    expect(ok({ action: 'resync', matchIds: ids, releaseOverride: true })).toBe(true);
    expect(ok({ action: 'cancel', matchIds: Array.from({ length: 51 }, (_, i) => `m${i}`) })).toBe(
      false,
    );
    expect(ok({ action: 'cancel', matchIds: Array.from({ length: 50 }, (_, i) => `m${i}`) })).toBe(
      true,
    );
    expect(ok({ action: 'cancel', matchIds: [] })).toBe(false);
    expect(ok({ action: 'cancel', matchIds: ['a', 'a'] })).toBe(false);
  });
  it('конструктор раунда: без matchIds lockAt обязателен; ≤ 5 матчей', () => {
    expect(adminRoundCreateSchema.safeParse({ index: 1 }).success).toBe(false);
    expect(adminRoundCreateSchema.safeParse({ lockAt: '2027-03-10T12:00:00Z' }).success).toBe(true);
    expect(adminRoundCreateSchema.safeParse({ matchIds: ['a', 'b'] }).success).toBe(true);
    expect(
      adminRoundCreateSchema.safeParse({ matchIds: ['1', '2', '3', '4', '5', '6'] }).success,
    ).toBe(false);
  });
  it('ручной матч: league обязателен без competitionId', () => {
    const body = { sport: 'FOOTBALL', home: 'A', away: 'B', startsAt: '2027-03-10T12:00:00Z' };
    expect(adminMatchCreateSchema.safeParse(body).success).toBe(false);
    expect(adminMatchCreateSchema.safeParse({ ...body, league: 'L' }).success).toBe(true);
    expect(adminMatchCreateSchema.safeParse({ ...body, competitionId: 'c1' }).success).toBe(true);
  });
});
