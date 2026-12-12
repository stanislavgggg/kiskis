import { describe, expect, it } from 'vitest';
import {
  POINTS_RULES,
  SEASON_PRIZES,
  adminAwardKey,
  awardKey,
  ledgerIdempotencyKey,
  listSeasonIds,
  planLedgerDeltas,
  pointsRulesSchema,
  rankSeason,
  roundAwardTargets,
  seasonBounds,
  seasonIdOf,
  seasonPrizeWinners,
  seasonPrizesSchema,
  seasonStatus,
  shiftSeasonId,
  tournamentWinTargets,
  type ExistingLedgerRow,
  type LedgerInsert,
} from './points';
import {
  adminPointsAdjustBodySchema,
  mePointsResponseSchema,
  seasonLeaderboardResponseSchema,
  seasonParamsSchema,
} from './schemas/points';

const asExisting = (rows: LedgerInsert[]): ExistingLedgerRow[] =>
  rows.map((r) => ({ ...r, subjectId: r.subjectId }));

describe('POINTS_RULES (SPEC §12.2)', () => {
  it('типизированный конфиг: целые ≥ 0, лишние ключи запрещены', () => {
    expect(POINTS_RULES).toEqual({ ROUND_SURVIVED: 10, EXACT_SKILL_SCORE: 5, TOURNAMENT_WIN: 100 });
    expect(() => pointsRulesSchema.parse({ ...POINTS_RULES, ROUND_SURVIVED: -1 })).toThrow();
    expect(() => pointsRulesSchema.parse({ ...POINTS_RULES, ROUND_SURVIVED: 1.5 })).toThrow();
    expect(() => pointsRulesSchema.parse({ ...POINTS_RULES, PURCHASE: 1 })).toThrow();
  });
});

describe('ключи идемпотентности', () => {
  it('awardKey / adminAwardKey / ledgerIdempotencyKey', () => {
    expect(awardKey('ROUND_SURVIVED', 'r1', 'e1')).toBe('ROUND_SURVIVED:r1:e1');
    expect(adminAwardKey('u1', 'r-1')).toBe('ADMIN_ADJUSTMENT:u1:r-1');
    expect(ledgerIdempotencyKey('k', 1)).toBe('k#1');
    expect(() => ledgerIdempotencyKey('k', 0)).toThrow();
  });
});

describe('planLedgerDeltas — идемпотентность начислений (AGENTS §8 п.3)', () => {
  const entries = [
    { entryId: 'e1', userId: 'u1', survived: true },
    { entryId: 'e2', userId: 'u2', survived: false },
  ];
  const preds = [
    { predictionId: 'p1', userId: 'u1', exact: true },
    { predictionId: 'p2', userId: 'u2', exact: false },
  ];

  it('первый расчёт: начисления только ненулевых целей, ключи #1', () => {
    const plan = planLedgerDeltas(roundAwardTargets('r1', entries, preds), []);
    expect(plan.map((r) => [r.idempotencyKey, r.amount])).toEqual([
      ['EXACT_SKILL_SCORE:r1:p1#1', 5],
      ['ROUND_SURVIVED:r1:e1#1', 10],
    ]);
  });

  it('повторный расчёт с тем же итогом ничего не добавляет', () => {
    const targets = roundAwardTargets('r1', entries, preds);
    const first = planLedgerDeltas(targets, []);
    expect(planLedgerDeltas(targets, asExisting(first))).toEqual([]);
  });

  it('пересчёт (override): сторно выбывшего и начисление «воскресшему» — новые ключи #2 / #1', () => {
    const first = planLedgerDeltas(roundAwardTargets('r1', entries, preds), []);
    const flipped = roundAwardTargets(
      'r1',
      [
        { entryId: 'e1', userId: 'u1', survived: false },
        { entryId: 'e2', userId: 'u2', survived: true },
      ],
      preds,
    );
    const second = planLedgerDeltas(flipped, asExisting(first));
    expect(second.map((r) => [r.idempotencyKey, r.amount])).toEqual([
      ['ROUND_SURVIVED:r1:e1#2', -10],
      ['ROUND_SURVIVED:r1:e2#1', 10],
    ]);
    // и повтор пересчёта — пусто
    expect(planLedgerDeltas(flipped, asExisting([...first, ...second]))).toEqual([]);
    // обратный пересчёт — третья запись слота e1
    const back = planLedgerDeltas(
      roundAwardTargets('r1', entries, preds),
      asExisting([...first, ...second]),
    );
    expect(back.map((r) => [r.idempotencyKey, r.amount])).toEqual([
      ['ROUND_SURVIVED:r1:e1#3', 10],
      ['ROUND_SURVIVED:r1:e2#2', -10],
    ]);
  });

  it('слот, исчезнувший из целей (матч отменён в рассчитанном раунде), снимается', () => {
    const first = planLedgerDeltas(roundAwardTargets('r1', entries, preds), []);
    const plan = planLedgerDeltas(roundAwardTargets('r1', entries, []), asExisting(first));
    expect(plan.map((r) => [r.idempotencyKey, r.amount])).toEqual([
      ['EXACT_SKILL_SCORE:r1:p1#2', -5],
    ]);
  });

  it('ручные корректировки в сверке не участвуют', () => {
    const plan = planLedgerDeltas(
      [],
      [
        {
          awardKey: adminAwardKey('u1', 'x'),
          userId: 'u1',
          reason: 'ADMIN_ADJUSTMENT',
          sourceType: 'ADMIN',
          sourceId: 'x',
          subjectId: null,
          amount: 50,
        },
      ],
    );
    expect(plan).toEqual([]);
  });

  it('TOURNAMENT_WIN: делёж — каждому победителю полная сумма; повтор — пусто', () => {
    const t = tournamentWinTargets('t1', [
      { entryId: 'e7', userId: 'u7' },
      { entryId: 'e8', userId: 'u8' },
    ]);
    const first = planLedgerDeltas(t, []);
    expect(first.map((r) => [r.userId, r.amount, r.sourceType])).toEqual([
      ['u7', 100, 'TOURNAMENT'],
      ['u8', 100, 'TOURNAMENT'],
    ]);
    expect(planLedgerDeltas(t, asExisting(first))).toEqual([]);
  });

  it('нулевое правило не создаёт записей', () => {
    const rules = { ...POINTS_RULES, EXACT_SKILL_SCORE: 0 };
    const plan = planLedgerDeltas(roundAwardTargets('r1', [], preds, rules), []);
    expect(plan).toEqual([]);
  });
});

describe('сезоны (SPEC §12.3) — календарный месяц UTC', () => {
  it('граница месяца: 23:59:59.999 — старый сезон, 00:00:00.000 — новый', () => {
    expect(seasonIdOf(new Date('2027-03-31T23:59:59.999Z'))).toBe('2027-03');
    expect(seasonIdOf(new Date('2027-04-01T00:00:00.000Z'))).toBe('2027-04');
    expect(seasonIdOf(new Date('2027-12-31T23:59:59.999Z'))).toBe('2027-12');
    expect(seasonIdOf(new Date('2028-01-01T00:00:00.000Z'))).toBe('2028-01');
  });
  it('границы и сдвиг (февраль високосного года, переход года)', () => {
    expect(seasonBounds('2028-02')).toEqual({
      startsAt: new Date('2028-02-01T00:00:00.000Z'),
      endsAt: new Date('2028-03-01T00:00:00.000Z'),
    });
    expect(shiftSeasonId('2027-01', -1)).toBe('2026-12');
    expect(shiftSeasonId('2027-12', 1)).toBe('2028-01');
    expect(() => seasonBounds('2027-13')).toThrow();
  });
  it('статус и список', () => {
    const now = new Date('2027-03-10T12:00:00Z');
    expect(seasonStatus('2027-03', now, false)).toBe('ACTIVE');
    expect(seasonStatus('2027-02', now, false)).toBe('ENDED');
    expect(seasonStatus('2027-02', now, true)).toBe('FINALIZED');
    expect(seasonStatus('2027-04', now, false)).toBeNull();
    expect(listSeasonIds('2026-12', now)).toEqual(['2027-03', '2027-02', '2027-01', '2026-12']);
    expect(listSeasonIds(null, now)).toEqual(['2027-03']);
    expect(listSeasonIds('2027-05', now)).toEqual(['2027-03']);
  });
  it('seasonId в пути валидируется', () => {
    expect(seasonParamsSchema.safeParse({ seasonId: '2027-03' }).success).toBe(true);
    for (const bad of ['2027-3', '2027-00', '27-03', '2027-03-01'])
      expect(seasonParamsSchema.safeParse({ seasonId: bad }).success).toBe(false);
  });
});

describe('rankSeason — тайбрейк месячного лидерборда', () => {
  const t = (s: string) => new Date(`2027-03-${s}Z`);
  it('очки ↓, затем кто раньше набрал итог, затем userId; бан и ≤ 0 — вне рейтинга', () => {
    const r = rankSeason([
      { userId: 'b', points: 50, reachedAt: t('10T10:00:00'), isBanned: false },
      { userId: 'a', points: 50, reachedAt: t('10T10:00:00'), isBanned: false },
      { userId: 'c', points: 50, reachedAt: t('09T10:00:00'), isBanned: false },
      { userId: 'd', points: 80, reachedAt: t('20T10:00:00'), isBanned: false },
      { userId: 'x', points: 999, reachedAt: t('01T10:00:00'), isBanned: true },
      { userId: 'z', points: 0, reachedAt: t('01T10:00:00'), isBanned: false },
      { userId: 'n', points: -5, reachedAt: t('01T10:00:00'), isBanned: false },
    ]);
    expect(r.map((s) => [s.rank, s.userId])).toEqual([
      [1, 'd'],
      [2, 'c'],
      [3, 'a'],
      [4, 'b'],
    ]);
  });
  it('призы: первые N мест; игроков меньше — меньше призов', () => {
    const r = rankSeason([
      { userId: 'a', points: 10, reachedAt: t('01T00:00:00'), isBanned: false },
      { userId: 'b', points: 5, reachedAt: t('01T00:00:00'), isBanned: false },
    ]);
    expect(seasonPrizeWinners(r)).toEqual([
      { place: 1, userId: 'a', points: 10, amount: '50.00' },
      { place: 2, userId: 'b', points: 5, amount: '30.00' },
    ]);
    expect(SEASON_PRIZES.map((p) => p.place)).toEqual([1, 2, 3]);
    expect(seasonPrizesSchema.safeParse([{ place: 2, amount: '1.00' }]).success).toBe(false);
    expect(seasonPrizesSchema.safeParse([]).success).toBe(true);
  });
});

describe('схемы API очков', () => {
  it('корректировка: ≠ 0, целое, в пределах, причина 3–500, requestId uuid, strict', () => {
    const ok = {
      amount: -20,
      note: 'duplicate award',
      requestId: '3f1c3a52-8f4e-4b9a-9a52-0d6c8a1b2c3d',
    };
    expect(adminPointsAdjustBodySchema.safeParse(ok).success).toBe(true);
    for (const bad of [
      { ...ok, amount: 0 },
      { ...ok, amount: 1.5 },
      { ...ok, amount: 100_001 },
      { ...ok, note: 'no' },
      { ...ok, requestId: 'abc' },
      { ...ok, extra: 1 },
    ])
      expect(adminPointsAdjustBodySchema.safeParse(bad).success).toBe(false);
  });
  it('ответы: лидерборд сезона и мой журнал', () => {
    const season = {
      id: '2027-03',
      startsAt: '2027-03-01T00:00:00.000Z',
      endsAt: '2027-04-01T00:00:00.000Z',
      status: 'ACTIVE',
    };
    expect(
      seasonLeaderboardResponseSchema.parse({
        season,
        items: [
          {
            rank: 1,
            publicName: 'SeedAlpha',
            points: 10,
            isMe: true,
            prize: { amount: '50.00', asset: 'USDT' },
          },
        ],
        nextCursor: null,
        me: { rank: 1, points: 10 },
      }).items,
    ).toHaveLength(1);
    expect(
      mePointsResponseSchema.safeParse({
        balance: 10,
        season: { id: '2027-03', points: 10, rank: 1 },
        items: [
          {
            id: 'l1',
            amount: 10,
            reason: 'ROUND_SURVIVED',
            sourceType: 'ROUND',
            isCorrection: false,
            seasonId: '2027-03',
            context: { tournamentId: 't', tournamentName: 'Seed', roundIndex: 1 },
            createdAt: '2027-03-10T12:00:00.000Z',
          },
        ],
        nextCursor: null,
      }).success,
    ).toBe(true);
  });
});
