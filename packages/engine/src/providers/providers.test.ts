import { describe, expect, it } from 'vitest';
import { ApiSportsProvider, parseBasketballGame, parseFootballFixture } from './apiSports';
import { FakeSportsProvider, type FakeProviderStore } from './fake';
import { createSportsProvider } from './factory';

class MemStore implements FakeProviderStore {
  h = new Map<string, Map<string, string>>();
  async hget(k: string, f: string) {
    return this.h.get(k)?.get(f) ?? null;
  }
  async hset(k: string, f: string, v: string) {
    const m = this.h.get(k) ?? new Map();
    m.set(f, v);
    this.h.set(k, m);
    return 1;
  }
  async hgetall(k: string) {
    return Object.fromEntries(this.h.get(k) ?? []);
  }
  async del(k: string) {
    this.h.delete(k);
    return 1;
  }
}

const footballRaw = (over: Record<string, unknown> = {}, status = 'FT') => ({
  fixture: { id: 101, date: '2027-03-10T18:00:00+00:00', status: { short: status } },
  league: { name: 'Premier League' },
  teams: {
    home: { name: 'A', logo: 'http://l/a.png', winner: true },
    away: { name: 'B', logo: 'http://l/b.png', winner: false },
  },
  goals: { home: 2, away: 1 },
  ...over,
});

describe('parseFootballFixture', () => {
  it('FT: победитель по флагу провайдера', () => {
    expect(parseFootballFixture(footballRaw())).toMatchObject({
      provider: 'api-sports:football',
      externalId: '101',
      status: 'FINISHED',
      winner: 'HOME',
      homeScore: 2,
      awayScore: 1,
      league: 'Premier League',
    });
  });
  it('ничья: оба winner=false → DRAW', () => {
    const raw = footballRaw({
      teams: { home: { name: 'A', winner: false }, away: { name: 'B', winner: false } },
      goals: { home: 1, away: 1 },
    });
    expect(parseFootballFixture(raw)?.winner).toBe('DRAW');
  });
  it('PEN: победитель по итоговому результату (флаг)', () => {
    const raw = footballRaw(
      {
        teams: { home: { name: 'A', winner: false }, away: { name: 'B', winner: true } },
        goals: { home: 1, away: 1 },
      },
      'PEN',
    );
    expect(parseFootballFixture(raw)).toMatchObject({ status: 'FINISHED', winner: 'AWAY' });
  });
  it('PST → POSTPONED, NS → SCHEDULED, неизвестный статус → null', () => {
    expect(parseFootballFixture(footballRaw({}, 'PST'))?.status).toBe('POSTPONED');
    expect(parseFootballFixture(footballRaw({}, 'NS'))?.status).toBe('SCHEDULED');
    expect(parseFootballFixture(footballRaw({}, 'XXX'))).toBeNull();
  });
  it('мусор → null', () => {
    expect(parseFootballFixture(null)).toBeNull();
    expect(parseFootballFixture({})).toBeNull();
  });
});

describe('parseBasketballGame', () => {
  const raw = (status = 'FT', home = 101, away = 98) => ({
    id: 55,
    timestamp: 1_800_000_000,
    status: { short: status },
    league: { name: 'NBA' },
    teams: { home: { name: 'H', logo: 'x' }, away: { name: 'W' } },
    scores: { home: { total: home }, away: { total: away } },
  });
  it('FT: победитель по счёту, время из timestamp', () => {
    const f = parseBasketballGame(raw())!;
    expect(f).toMatchObject({
      provider: 'api-sports:basketball',
      externalId: '55',
      status: 'FINISHED',
      winner: 'HOME',
      homeScore: 101,
      awayScore: 98,
    });
    expect(f.startsAt?.getTime()).toBe(1_800_000_000_000);
  });
  it('AOT (после овертайма) → FINISHED', () => {
    expect(parseBasketballGame(raw('AOT', 90, 95))).toMatchObject({
      status: 'FINISHED',
      winner: 'AWAY',
    });
  });
});

describe('ApiSportsProvider', () => {
  it('требует ключ; шлёт x-apisports-key', async () => {
    expect(() => new ApiSportsProvider({ apiKey: '' })).toThrow();
    const calls: { url: string; key: string | null }[] = [];
    const fetchMock = (async (url: URL, init: RequestInit) => {
      calls.push({ url: String(url), key: new Headers(init.headers).get('x-apisports-key') });
      return new Response(JSON.stringify({ errors: [], response: [footballRaw()] }), {
        status: 200,
      });
    }) as unknown as typeof fetch;
    const p = new ApiSportsProvider({ apiKey: 'secret', fetch: fetchMock });
    const out = await p.fetchByExternalIds('FOOTBALL', ['101', '102']);
    expect(out).toHaveLength(1);
    expect(calls[0]).toEqual({
      url: 'https://v3.football.api-sports.io/fixtures?ids=101-102',
      key: 'secret',
    });
  });
  it('HTTP-ошибка и errors в теле → ProviderError', async () => {
    const bad = (async () => new Response('x', { status: 500 })) as unknown as typeof fetch;
    await expect(
      new ApiSportsProvider({ apiKey: 'k', fetch: bad }).fetchByExternalIds('FOOTBALL', ['1']),
    ).rejects.toThrow(/HTTP 500/);
    const errBody = (async () =>
      new Response(JSON.stringify({ errors: { token: 'bad' }, response: [] }), {
        status: 200,
      })) as unknown as typeof fetch;
    await expect(
      new ApiSportsProvider({ apiKey: 'k', fetch: errBody }).fetchByExternalIds('FOOTBALL', ['1']),
    ).rejects.toThrow(/token/);
  });
  it('fetchFixtures: окно по дням, фильтр лиги и времени', async () => {
    const urls: string[] = [];
    const fetchMock = (async (url: URL) => {
      urls.push(String(url));
      return new Response(
        JSON.stringify({
          errors: [],
          response: [
            footballRaw(),
            footballRaw({
              league: { name: 'Other' },
              fixture: { id: 7, date: '2027-03-10T19:00:00+00:00', status: { short: 'NS' } },
            }),
          ],
        }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;
    const p = new ApiSportsProvider({ apiKey: 'k', fetch: fetchMock });
    const out = await p.fetchFixtures({
      sport: 'FOOTBALL',
      league: 'premier',
      from: new Date('2027-03-10T00:00:00Z'),
      to: new Date('2027-03-10T23:00:00Z'),
    });
    expect(urls).toEqual(['https://v3.football.api-sports.io/fixtures?date=2027-03-10']);
    expect(out.map((f) => f.externalId)).toEqual(['101']);
  });
});

describe('FakeSportsProvider', () => {
  const fx = {
    sport: 'FOOTBALL' as const,
    league: 'L',
    home: 'A',
    away: 'B',
    startsAt: '2027-03-11T12:00:00.000Z',
    status: 'SCHEDULED' as const,
  };
  it('запрещён вне staging|preview', () => {
    for (const env of ['production', 'development'] as const)
      expect(() => new FakeSportsProvider(env, new MemStore())).toThrow();
  });
  it('хранит состояние в store, отдаёт по окну и по id', async () => {
    const p = new FakeSportsProvider('preview', new MemStore());
    await p.setFixture('f1', fx);
    await p.setFixture('f2', { ...fx, sport: 'BASKETBALL' });
    await p.setFixture('f3', { ...fx, startsAt: null, status: 'POSTPONED' });
    const win = await p.fetchFixtures({
      sport: 'FOOTBALL',
      from: new Date('2027-03-11T00:00:00Z'),
      to: new Date('2027-03-12T00:00:00Z'),
    });
    expect(win.map((f) => f.externalId)).toEqual(['f1']);
    const byId = await p.fetchByExternalIds('FOOTBALL', ['f1', 'f3', 'f2']);
    expect(byId.map((f) => f.externalId)).toEqual(['f1', 'f3']);
    expect(byId[1]!.startsAt).toBeNull();
    expect(byId[0]!.provider).toBe('fake');
  });
  it('setFixture валидирует Zod', async () => {
    const p = new FakeSportsProvider('staging', new MemStore());
    await expect(p.setFixture('x', { ...fx, status: 'BOGUS' as never })).rejects.toThrow();
  });
});

describe('createSportsProvider', () => {
  it('staging|preview → fake; production без ключа → null; с ключом → api-sports', () => {
    const store = new MemStore();
    expect(createSportsProvider({ appEnv: 'preview', store })?.providerName('FOOTBALL')).toBe(
      'fake',
    );
    expect(createSportsProvider({ appEnv: 'production', store })).toBeNull();
    expect(
      createSportsProvider({ appEnv: 'production', apiKey: 'k', store })?.providerName(
        'BASKETBALL',
      ),
    ).toBe('api-sports:basketball');
  });
});
