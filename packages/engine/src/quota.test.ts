import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  DbQuotaGate,
  QuotaExhaustedError,
  getProviderUsage,
  quotaLimit,
  usageFlags,
  usageDayKey,
} from './quota';
import { FakeSportsProvider, type FakeProviderStore } from './providers/fake';
import { ApiSportsProvider } from './providers/apiSports';
import { db, FakeClock, H, hasDb, resetDb, T0 } from './testing/db';

const cfg = { budget: 10, reserve: 3 };
const clock = new FakeClock(T0);

describe('quota: чистые правила', () => {
  it('лимит: live — бюджет, остальное — бюджет − резерв', () => {
    expect(quotaLimit(cfg, 'live')).toBe(10);
    expect(quotaLimit(cfg, 'normal')).toBe(7);
  });
  it('флаги exhausted / reserveOnly', () => {
    expect(usageFlags(6, null, cfg)).toEqual({ exhausted: false, reserveOnly: false });
    expect(usageFlags(7, null, cfg)).toEqual({ exhausted: false, reserveOnly: true });
    expect(usageFlags(10, null, cfg)).toEqual({ exhausted: true, reserveOnly: true });
    expect(usageFlags(0, 0, cfg).exhausted).toBe(true);
  });
  it('сутки — UTC', () => {
    expect(usageDayKey(new Date('2027-03-10T23:59:59Z'))).toBe('2027-03-10');
    expect(usageDayKey(new Date('2027-03-11T00:00:00Z'))).toBe('2027-03-11');
  });
});

describe.skipIf(!hasDb)('DbQuotaGate', () => {
  beforeEach(resetDb);
  afterAll(() => db.$disconnect());
  const gate = () => new DbQuotaGate(db, clock, cfg);
  const requests = async () =>
    (await db.providerUsage.findFirst({ where: { provider: 'fake' } }))?.requests ?? 0;

  it('обычные операции — до budget − reserve, живой синк — до budget', async () => {
    for (let i = 0; i < 7; i++) await gate().acquire('fake', 'normal');
    await expect(gate().acquire('fake', 'normal')).rejects.toBeInstanceOf(QuotaExhaustedError);
    expect(await requests()).toBe(7);
    for (let i = 0; i < 3; i++) await gate().acquire('fake', 'live');
    await expect(gate().acquire('fake', 'live')).rejects.toBeInstanceOf(QuotaExhaustedError);
    expect(await requests()).toBe(10);
  });

  it('параллельные инкременты не превышают лимит', async () => {
    const results = await Promise.allSettled(
      Array.from({ length: 25 }, () => gate().acquire('fake', 'normal')),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(7);
    expect(await requests()).toBe(7);
  });

  it('remainingReported = 0 — исчерпано даже для живого синка', async () => {
    await gate().acquire('fake', 'live');
    await gate().reportRemaining('fake', 0);
    await expect(gate().acquire('fake', 'live')).rejects.toBeInstanceOf(QuotaExhaustedError);
  });

  it('счётчик по UTC-суткам Clock: новый день — новая строка', async () => {
    const c = new FakeClock(T0);
    const g = new DbQuotaGate(db, c, cfg);
    for (let i = 0; i < 7; i++) await g.acquire('fake', 'normal');
    await expect(g.acquire('fake', 'normal')).rejects.toBeInstanceOf(QuotaExhaustedError);
    c.set(new Date(T0.getTime() + 24 * H));
    await g.acquire('fake', 'normal');
    const rows = await db.providerUsage.findMany({ orderBy: { day: 'asc' } });
    expect(rows.map((r) => [r.day.toISOString().slice(0, 10), r.requests])).toEqual([
      ['2027-03-10', 7],
      ['2027-03-11', 1],
    ]);
  });

  it('getProviderUsage: дни без запросов = 0, новые сверху, флаги', async () => {
    for (let i = 0; i < 7; i++) await gate().acquire('fake', 'normal');
    const items = await getProviderUsage(db, clock, ['fake'], 2, cfg);
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({
      day: '2027-03-10',
      requests: 7,
      budget: 10,
      reserve: 3,
      exhausted: false,
      reserveOnly: true,
    });
    expect(items[1]).toMatchObject({ day: '2027-03-09', requests: 0, reserveOnly: false });
  });
});

describe.skipIf(!hasDb)('провайдеры считают запросы', () => {
  beforeEach(resetDb);
  const store: FakeProviderStore = {
    hget: async () => null,
    hset: async () => 1,
    hgetall: async () => ({}),
    del: async () => 1,
  };

  it('fake: каждый вызов метода — 1 запрос; при исчерпании — QuotaExhaustedError без вызова', async () => {
    const p = new FakeSportsProvider('preview', store, undefined, new DbQuotaGate(db, clock, cfg));
    await p.searchCompetitions({ sport: 'FOOTBALL' });
    await p.getCompetition('FOOTBALL', 'x');
    await p.fetchByExternalIds('FOOTBALL', ['a']);
    expect((await db.providerUsage.findFirst())?.requests).toBe(3);
    for (let i = 0; i < 4; i++) await p.searchCompetitions({ sport: 'FOOTBALL' });
    await expect(p.searchCompetitions({ sport: 'FOOTBALL' })).rejects.toBeInstanceOf(
      QuotaExhaustedError,
    );
    // живой синк использует резерв
    await expect(p.fetchByExternalIds('FOOTBALL', ['a'], { priority: 'live' })).resolves.toEqual(
      [],
    );
  });

  it('api-sports: квота проверяется ДО HTTP-запроса, remaining из заголовка сохраняется', async () => {
    let calls = 0;
    const fetchMock = (async () => {
      calls++;
      return new Response(JSON.stringify({ errors: [], response: [] }), {
        status: 200,
        headers: { 'x-ratelimit-requests-remaining': '0' },
      });
    }) as unknown as typeof fetch;
    const p = new ApiSportsProvider({
      apiKey: 'k',
      fetch: fetchMock,
      quota: new DbQuotaGate(db, clock, cfg),
    });
    await p.searchCompetitions({ sport: 'FOOTBALL', name: 'abc' });
    expect(calls).toBe(1);
    const row = await db.providerUsage.findFirstOrThrow({
      where: { provider: 'api-sports:football' },
    });
    expect(row).toMatchObject({ requests: 1, remainingReported: 0 });
    await expect(p.getCompetition('FOOTBALL', '39')).rejects.toBeInstanceOf(QuotaExhaustedError);
    expect(calls).toBe(1);
  });
});
