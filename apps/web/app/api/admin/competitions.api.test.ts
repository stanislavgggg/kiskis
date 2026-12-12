/** GGG-121: Match Center — соревнования, каталог, track/sync, квота (BE-33, BE-34, BE-36). */
import { beforeEach, describe, expect, it } from 'vitest';
import { DbQuotaGate, FakeSportsProvider, type FakeProviderStore } from '@kiskis/engine';
import * as competitions from './competitions/route';
import * as catalog from './competitions/catalog/route';
import * as track from './competitions/track/route';
import * as one from './competitions/[id]/route';
import * as untrack from './competitions/[id]/untrack/route';
import * as sync from './competitions/[id]/sync/route';
import * as usage from './provider/usage/route';
import {
  FakeClock,
  H,
  T0,
  at,
  auditRows,
  call,
  db,
  expectError,
  hasDb,
  mkAdmin,
  mkMatch,
  mkUser,
  resetDb,
  useTestDeps,
} from '@/server/testing/db';

const clock = new FakeClock(T0);
const DAY = 24 * H;
const cfg = { budget: 100, reserve: 20 };

class MemStore implements FakeProviderStore {
  h: Record<string, Record<string, string>> = {};
  async hget(k: string, f: string) {
    return this.h[k]?.[f] ?? null;
  }
  async hset(k: string, f: string, v: string) {
    (this.h[k] ??= {})[f] = v;
  }
  async hgetall(k: string) {
    return { ...(this.h[k] ?? {}) };
  }
  async del(k: string) {
    delete this.h[k];
  }
}

let admin: string;
let provider: FakeSportsProvider;
const requests = async () => (await db.providerUsage.findFirst())?.requests ?? 0;

const GET = (h: Parameters<typeof call>[0], url: string, user: string | null = admin) =>
  call(h, { url: `http://x${url}`, user });
const POST = (
  h: Parameters<typeof call>[0],
  body?: unknown,
  params?: Record<string, string>,
  user: string | null = admin,
) => call(h, { method: 'POST', user, body, params });

const mkComp = (over: Record<string, unknown> = {}) =>
  db.competition.create({
    data: {
      provider: 'fake',
      externalId: 'fake-epl',
      sport: 'FOOTBALL',
      type: 'LEAGUE',
      name: 'Seed Premier',
      country: 'England',
      currentSeason: '2026',
      isTracked: true,
      ...over,
    },
  });

const setComp = (
  id: string,
  over: Partial<Parameters<FakeSportsProvider['setCompetition']>[1]> = {},
) =>
  provider.setCompetition(id, {
    sport: 'FOOTBALL',
    type: 'LEAGUE',
    name: 'Seed Premier',
    country: 'England',
    currentSeason: '2026',
    ...over,
  });
const setFix = (id: string, over: Partial<Parameters<FakeSportsProvider['setFixture']>[1]> = {}) =>
  provider.setFixture(id, {
    sport: 'FOOTBALL',
    league: 'Seed Premier',
    home: `${id} H`,
    away: `${id} A`,
    startsAt: at(DAY).toISOString(),
    status: 'SCHEDULED',
    competitionExternalId: 'fake-epl',
    season: '2026',
    ...over,
  });

beforeEach(async () => {
  await resetDb();
  clock.set(T0);
  provider = new FakeSportsProvider(
    'preview',
    new MemStore(),
    undefined,
    new DbQuotaGate(db, clock, cfg),
  );
  const deps = useTestDeps(clock, provider);
  deps.quotaConfig = cfg;
  admin = (await mkAdmin()).id;
});

describe.skipIf(!hasDb)('competitions: список', () => {
  it('порядок isTracked ↓, sport, name; counts (past/upcoming, без CANCELLED); фильтры; пагинация', async () => {
    const epl = await mkComp();
    const nba = await mkComp({
      externalId: 'fake-nba',
      sport: 'BASKETBALL',
      name: 'Hoops',
      country: 'USA',
      currentSeason: '2026-2027',
    });
    const off = await mkComp({
      externalId: 'fake-off',
      name: 'AAA Off',
      country: 'Spain',
      isTracked: false,
      type: 'CUP',
    });
    await mkMatch({ competitionId: epl.id, startsAt: at(-DAY) });
    await mkMatch({ competitionId: epl.id, startsAt: at(DAY) });
    await mkMatch({ competitionId: epl.id, startsAt: at(2 * DAY) });
    await mkMatch({ competitionId: epl.id, startsAt: at(2 * DAY), status: 'CANCELLED' });
    await mkMatch({ competitionId: epl.id, startsAt: T0 }); // ровно now — upcoming
    const res = await GET(competitions.GET, '/api/admin/competitions');
    const body = (await res.json()) as { items: { id: string; counts: object }[] };
    expect(res.status).toBe(200);
    expect(body.items.map((c) => c.id)).toEqual([epl.id, nba.id, off.id]);
    expect(body.items[0]!.counts).toEqual({ past: 1, upcoming: 3 });
    const ids = async (qs: string) =>
      (
        (await (await GET(competitions.GET, `/api/admin/competitions${qs}`)).json()) as {
          items: { id: string }[];
        }
      ).items.map((c) => c.id);
    expect(await ids('?sport=BASKETBALL')).toEqual([nba.id]);
    expect(await ids('?type=CUP')).toEqual([off.id]);
    expect(await ids('?tracked=false')).toEqual([off.id]);
    expect(await ids('?q=ENGL')).toEqual([epl.id]);
    expect(await ids('?q=hoops')).toEqual([nba.id]);
    const p1 = (await (await GET(competitions.GET, '/api/admin/competitions?limit=2')).json()) as {
      nextCursor: string;
    };
    expect(await ids(`?limit=2&cursor=${p1.nextCursor}`)).toEqual([off.id]);
    expect(await requests()).toBe(0); // провайдера не вызывает
  });

  it('403 игроку, 401 анониму; формат ошибки', async () => {
    const player = await mkUser();
    await expectError(
      await GET(competitions.GET, '/api/admin/competitions', player.id),
      403,
      'FORBIDDEN',
    );
    await expectError(
      await GET(competitions.GET, '/api/admin/competitions', null),
      401,
      'UNAUTHENTICATED',
    );
    await expectError(
      await POST(track.POST, { sport: 'FOOTBALL', externalId: 'x' }, {}, player.id),
      403,
      'FORBIDDEN',
    );
    await expectError(
      await GET(usage.GET, '/api/admin/provider/usage', null),
      401,
      'UNAUTHENTICATED',
    );
    expect(await requests()).toBe(0);
  });
});

describe.skipIf(!hasDb)('competitions: каталог и «Отслеживать» (BE-33)', () => {
  beforeEach(async () => {
    await setComp('fake-epl');
    await setComp('fake-ucl', { type: 'CUP', name: 'Seed Champions Cup', country: 'World' });
    await setComp('fake-cup2', { type: 'CUP', name: 'Seed National Cup' });
    await setComp('fake-nba', { sport: 'BASKETBALL', name: 'Hoops', country: 'USA' });
  });

  it('каталог: join с БД, 1 запрос, ничего не пишет; валидация', async () => {
    const epl = await mkComp();
    const res = await GET(catalog.GET, '/api/admin/competitions/catalog?sport=FOOTBALL');
    const body = (await res.json()) as {
      items: { externalId: string; competitionId: string | null; isTracked: boolean }[];
      truncated: boolean;
    };
    expect(res.status).toBe(200);
    expect(body.truncated).toBe(false);
    expect(body.items.map((i) => i.externalId)).toEqual(['fake-cup2', 'fake-epl', 'fake-ucl']);
    expect(body.items.find((i) => i.externalId === 'fake-epl')).toMatchObject({
      competitionId: epl.id,
      isTracked: true,
    });
    expect(body.items.find((i) => i.externalId === 'fake-cup2')).toMatchObject({
      competitionId: null,
      isTracked: false,
    });
    expect(await requests()).toBe(1);
    expect(await db.competition.count()).toBe(1);
    const f = async (qs: string) =>
      (await GET(catalog.GET, `/api/admin/competitions/catalog${qs}`)).status;
    expect(await f('?sport=FOOTBALL&name=ab')).toBe(400);
    expect(await f('')).toBe(400);
    expect(await f('?name=champ')).toBe(400);
    expect(await f('?sport=FOOTBALL&type=BAD')).toBe(400);
    const named = (await (
      await GET(
        catalog.GET,
        '/api/admin/competitions/catalog?sport=FOOTBALL&name=champions&type=CUP',
      )
    ).json()) as { items: unknown[] };
    expect(named.items).toHaveLength(1);
  });

  it('каталог усечён до 200 элементов (truncated)', async () => {
    for (let i = 0; i < 205; i++) await setComp(`bulk-${i}`, { name: `Bulk ${i}` });
    const body = (await (
      await GET(catalog.GET, '/api/admin/competitions/catalog?sport=FOOTBALL&name=bulk')
    ).json()) as { items: unknown[]; truncated: boolean };
    expect(body.items).toHaveLength(200);
    expect(body.truncated).toBe(true);
  });

  it('track: новая — создаётся (1 запрос), повтор — 200 без записи; неизвестная — 404', async () => {
    const r1 = await POST(track.POST, { sport: 'FOOTBALL', externalId: 'fake-cup2' });
    const c = (await r1.json()) as {
      id: string;
      type: string;
      isTracked: boolean;
      currentSeason: string;
    };
    expect(r1.status).toBe(200);
    expect(c).toMatchObject({ type: 'CUP', isTracked: true, currentSeason: '2026' });
    expect(await requests()).toBe(1);
    const rows = await auditRows({ action: 'COMPETITION_TRACK' });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ entityType: 'Competition', entityId: c.id });
    expect(rows[0]!.meta).toMatchObject({ created: true });
    expect((await POST(track.POST, { sport: 'FOOTBALL', externalId: 'fake-cup2' })).status).toBe(
      200,
    );
    expect(await auditRows({ action: 'COMPETITION_TRACK' })).toHaveLength(1);
    expect(await requests()).toBe(1);
    await expectError(
      await POST(track.POST, { sport: 'FOOTBALL', externalId: 'nope' }),
      404,
      'NOT_FOUND',
    );
    await expectError(
      await POST(track.POST, { sport: 'RUGBY', externalId: 'x' }),
      400,
      'VALIDATION_ERROR',
    );
    await expectError(await POST(track.POST, { sport: 'FOOTBALL' }), 400, 'VALIDATION_ERROR');
  });

  it('untrack дважды — одна запись, матчи остаются; повторный track без запроса к провайдеру', async () => {
    const epl = await mkComp();
    const m = await mkMatch({ competitionId: epl.id });
    const p = { id: epl.id };
    expect(
      ((await (await POST(untrack.POST, undefined, p)).json()) as { isTracked: boolean }).isTracked,
    ).toBe(false);
    expect((await POST(untrack.POST, undefined, p)).status).toBe(200);
    expect(await auditRows({ action: 'COMPETITION_UNTRACK' })).toHaveLength(1);
    expect((await db.match.findUniqueOrThrow({ where: { id: m.id } })).competitionId).toBe(epl.id);
    const before = await requests();
    const r = await POST(track.POST, { sport: 'FOOTBALL', externalId: 'fake-epl' });
    expect(((await r.json()) as { isTracked: boolean }).isTracked).toBe(true);
    expect(await requests()).toBe(before);
    expect(await auditRows({ action: 'COMPETITION_TRACK' })).toHaveLength(1);
    await expectError(await POST(untrack.POST, undefined, { id: 'nope' }), 404, 'NOT_FOUND');
  });

  it('PATCH currentSeason: меняется с записью COMPETITION_UPDATE; без изменений — без записи; формат', async () => {
    const epl = await mkComp();
    const patch = (b: unknown) =>
      call(one.PATCH, { method: 'PATCH', user: admin, params: { id: epl.id }, body: b });
    const r = await patch({ currentSeason: '2027' });
    expect(((await r.json()) as { currentSeason: string }).currentSeason).toBe('2027');
    const rows = await auditRows({ action: 'COMPETITION_UPDATE' });
    expect(rows).toHaveLength(1);
    expect(rows[0]!.meta).toMatchObject({
      changes: { currentSeason: { from: '2026', to: '2027' } },
    });
    expect((await patch({ currentSeason: '2027' })).status).toBe(200);
    expect(await auditRows({ action: 'COMPETITION_UPDATE' })).toHaveLength(1);
    expect((await patch({ currentSeason: '2026-2027' })).status).toBe(200);
    await expectError(await patch({ currentSeason: '27/28' }), 400, 'VALIDATION_ERROR');
    await expectError(await patch({ currentSeason: '2027', extra: 1 }), 400, 'VALIDATION_ERROR');
  });

  it('провайдер не зарегистрирован → 404 на каталог/track/sync/usage', async () => {
    const epl = await mkComp();
    const deps = useTestDeps(clock, null);
    deps.quotaConfig = cfg;
    await expectError(
      await GET(catalog.GET, '/api/admin/competitions/catalog?sport=FOOTBALL'),
      404,
      'NOT_FOUND',
    );
    await expectError(
      await POST(track.POST, { sport: 'FOOTBALL', externalId: 'x' }),
      404,
      'NOT_FOUND',
    );
    await expectError(await POST(sync.POST, undefined, { id: epl.id }), 404, 'NOT_FOUND');
    await expectError(await GET(usage.GET, '/api/admin/provider/usage'), 404, 'NOT_FOUND');
  });
});

describe.skipIf(!hasDb)('competitions: «Синхронизировать сейчас» (BE-34)', () => {
  const doSync = (id: string) => POST(sync.POST, undefined, { id });

  it('импорт окна: created, ответ с competition, одна запись COMPETITION_SYNC; повтор — без записи', async () => {
    const c = await mkComp({ isTracked: false });
    await setFix('in', { stage: 'Regular Season - 3', venue: 'Arena' });
    await setFix('past', { startsAt: at(-3 * DAY).toISOString() });
    await setFix('old', { startsAt: at(-8 * DAY).toISOString() });
    await setFix('far', { startsAt: at(31 * DAY).toISOString() });
    const r1 = await doSync(c.id);
    const b1 = (await r1.json()) as {
      created: number;
      matchIds: string[];
      competition: { lastSyncedAt: string; lastSyncError: null; counts: object };
    };
    expect(r1.status).toBe(200);
    expect(b1.created).toBe(2);
    expect(b1.competition.lastSyncedAt).toBe(T0.toISOString());
    expect(b1.competition.counts).toEqual({ past: 1, upcoming: 1 });
    expect(await requests()).toBe(1); // сезон известен — ровно 1 запрос
    const rows = await auditRows({ action: 'COMPETITION_SYNC' });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ entityType: 'Competition', entityId: c.id });
    expect((rows[0]!.meta as { matchIds: string[] }).matchIds.sort()).toEqual(
      [...b1.matchIds].sort(),
    );
    const m = await db.match.findFirstOrThrow({ where: { externalId: 'in' } });
    expect(m).toMatchObject({
      competitionId: c.id,
      season: '2026',
      stage: 'Regular Season - 3',
      venue: 'Arena',
    });
    const logs = await db.matchSyncLog.findMany({ where: { matchId: m.id } });
    expect(logs).toMatchObject([{ kind: 'CREATED', trigger: 'COMPETITION_SYNC' }]);
    const r2 = await doSync(c.id);
    expect(await r2.json()).toMatchObject({ created: 0, updated: 0 });
    expect(await auditRows({ action: 'COMPETITION_SYNC' })).toHaveLength(1);
    expect(await db.match.count()).toBe(2);
  });

  it('currentSeason = null: сезон из провайдера сохраняется; не сообщён → 422 COMPETITION_SEASON_UNKNOWN', async () => {
    const c = await mkComp({ currentSeason: null });
    await expectError(await doSync(c.id), 422, 'COMPETITION_SEASON_UNKNOWN');
    expect(await db.match.count()).toBe(0);
    expect(await auditRows()).toHaveLength(0);
    await setComp('fake-epl', { currentSeason: '2027' });
    await setFix('s1', { season: '2027' });
    const r = await doSync(c.id);
    expect(((await r.json()) as { created: number }).created).toBe(1);
    expect((await db.competition.findUniqueOrThrow({ where: { id: c.id } })).currentSeason).toBe(
      '2027',
    );
  });

  it('квота исчерпана → 429, матчи и журнал не меняются, lastSyncError', async () => {
    const c = await mkComp();
    await setFix('q1');
    await db.providerUsage.create({
      data: { provider: 'fake', day: new Date('2027-03-10T00:00:00Z'), requests: 80 },
    });
    await expectError(await doSync(c.id), 429, 'PROVIDER_QUOTA_EXHAUSTED');
    expect(await db.match.count()).toBe(0);
    expect(await auditRows()).toHaveLength(0);
    const row = await db.competition.findUniqueOrThrow({ where: { id: c.id } });
    expect(row.lastSyncError).toBe('PROVIDER_QUOTA_EXHAUSTED');
    expect(row.lastSyncedAt).toBeNull();
    // каталог и track тоже 429
    await expectError(
      await GET(catalog.GET, '/api/admin/competitions/catalog?sport=FOOTBALL'),
      429,
      'PROVIDER_QUOTA_EXHAUSTED',
    );
    await expectError(
      await POST(track.POST, { sport: 'FOOTBALL', externalId: 'x' }),
      429,
      'PROVIDER_QUOTA_EXHAUSTED',
    );
  });

  it('сбой провайдера → 502 PROVIDER_ERROR, lastSyncError; успех потом сбрасывает ошибку', async () => {
    const c = await mkComp();
    await setFix('e1');
    const real = provider.fetchCompetitionFixtures.bind(provider);
    const { ProviderError } = await import('@kiskis/engine');
    provider.fetchCompetitionFixtures = async () => {
      throw new ProviderError('upstream');
    };
    await expectError(await doSync(c.id), 502, 'PROVIDER_ERROR');
    expect((await db.competition.findUniqueOrThrow({ where: { id: c.id } })).lastSyncError).toBe(
      'PROVIDER_ERROR',
    );
    provider.fetchCompetitionFixtures = real;
    await doSync(c.id);
    expect(
      (await db.competition.findUniqueOrThrow({ where: { id: c.id } })).lastSyncError,
    ).toBeNull();
    await expectError(await doSync('nope'), 404, 'NOT_FOUND');
  });

  it('override не перезаписывается синком соревнования', async () => {
    const c = await mkComp();
    await setFix('o1');
    await doSync(c.id);
    const m = await db.match.findFirstOrThrow({ where: { externalId: 'o1' } });
    await db.match.update({
      where: { id: m.id },
      data: { status: 'FINISHED', winner: 'AWAY', overriddenBy: admin, overriddenAt: T0 },
    });
    await setFix('o1', { status: 'FINISHED', winner: 'HOME', homeScore: 1, awayScore: 0 });
    const r = (await (await doSync(c.id)).json()) as { skippedOverridden: number; updated: number };
    expect(r).toMatchObject({ skippedOverridden: 1, updated: 0 });
    expect(await db.match.findUniqueOrThrow({ where: { id: m.id } })).toMatchObject({
      winner: 'AWAY',
      providerWinner: 'HOME',
    });
  });
});

describe.skipIf(!hasDb)('provider/usage (BE-36)', () => {
  it('сегодня без запросов = 0; бюджет/резерв из конфига; флаги; days 1–7', async () => {
    const res = await GET(usage.GET, '/api/admin/provider/usage');
    expect(await res.json()).toEqual({
      items: [
        {
          provider: 'fake',
          day: '2027-03-10',
          requests: 0,
          budget: 100,
          reserve: 20,
          remainingReported: null,
          exhausted: false,
          reserveOnly: false,
        },
      ],
    });
    await db.providerUsage.create({
      data: { provider: 'fake', day: new Date('2027-03-10T00:00:00Z'), requests: 80 },
    });
    await db.providerUsage.create({
      data: { provider: 'fake', day: new Date('2027-03-09T00:00:00Z'), requests: 100 },
    });
    const body = (await (await GET(usage.GET, '/api/admin/provider/usage?days=3')).json()) as {
      items: { day: string; requests: number; exhausted: boolean; reserveOnly: boolean }[];
    };
    expect(body.items.map((i) => [i.day, i.requests, i.exhausted, i.reserveOnly])).toEqual([
      ['2027-03-10', 80, false, true],
      ['2027-03-09', 100, true, true],
      ['2027-03-08', 0, false, false],
    ]);
    expect((await GET(usage.GET, '/api/admin/provider/usage?days=8')).status).toBe(400);
    expect((await GET(usage.GET, '/api/admin/provider/usage?days=0')).status).toBe(400);
  });

  it('remainingReported = 0 → exhausted', async () => {
    await db.providerUsage.create({
      data: {
        provider: 'fake',
        day: new Date('2027-03-10T00:00:00Z'),
        requests: 1,
        remainingReported: 0,
      },
    });
    const body = (await (await GET(usage.GET, '/api/admin/provider/usage')).json()) as {
      items: { exhausted: boolean }[];
    };
    expect(body.items[0]!.exhausted).toBe(true);
  });
});
