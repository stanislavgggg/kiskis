import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_COMPETITIONS,
  competitionImportWindow,
  isCompetitionImportStale,
} from '@kiskis/shared';
import {
  bootstrapDefaultCompetitions,
  needsCompetitionsCatchUp,
  runCompetitionsImport,
  syncCompetition,
} from './competitions';
import {
  FakeSportsProvider,
  type FakeFixtureInput,
  type FakeProviderStore,
} from './providers/fake';
import { DbQuotaGate } from './quota';
import { runSyncIteration } from './sync';
import {
  at,
  db,
  FakeClock,
  H,
  hasDb,
  mkMatch,
  mkRound,
  mkTournament,
  resetDb,
  T0,
} from './testing/db';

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

const DAY = 24 * H;
const clock = new FakeClock(T0);
const cfg = { budget: 100, reserve: 20 };
const fixture = (over: Partial<FakeFixtureInput> = {}): FakeFixtureInput => ({
  sport: 'FOOTBALL',
  league: 'Seed Premier',
  home: 'A',
  away: 'B',
  startsAt: at(DAY).toISOString(),
  status: 'SCHEDULED',
  competitionExternalId: 'fake-epl',
  season: '2026',
  ...over,
});

describe('окно импорта и догоняющий запуск (по Clock)', () => {
  it('окно [now − 7 д, now + 30 д], границы включительно', () => {
    const w = competitionImportWindow(T0);
    expect(w.from.getTime()).toBe(T0.getTime() - 7 * DAY);
    expect(w.to.getTime()).toBe(T0.getTime() + 30 * DAY);
  });
  it('stale: null — да, ровно 24 ч — нет, старше — да', () => {
    expect(isCompetitionImportStale(null, T0)).toBe(true);
    expect(isCompetitionImportStale(new Date(T0.getTime() - 24 * H), T0)).toBe(false);
    expect(isCompetitionImportStale(new Date(T0.getTime() - 24 * H - 1), T0)).toBe(true);
  });
});

describe.skipIf(!hasDb)('competitions: bootstrap, sync, daily import', () => {
  let store: MemStore;
  let provider: FakeSportsProvider;
  const comp = (over: Record<string, unknown> = {}) =>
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
  beforeEach(async () => {
    await resetDb();
    clock.set(T0);
    store = new MemStore();
    provider = new FakeSportsProvider('preview', store, undefined, new DbQuotaGate(db, clock, cfg));
  });
  afterAll(() => db.$disconnect());

  it('bootstrap fake: 3 строки, повтор не меняет, isTracked = false сохраняется, без запросов к провайдеру', async () => {
    expect(await bootstrapDefaultCompetitions(db, provider)).toBe(3);
    await db.competition.updateMany({
      where: { externalId: 'fake-ucl' },
      data: { isTracked: false },
    });
    expect(await bootstrapDefaultCompetitions(db, provider)).toBe(0);
    const rows = await db.competition.findMany({ orderBy: { externalId: 'asc' } });
    expect(rows.map((r) => [r.externalId, r.isTracked])).toEqual([
      ['fake-epl', true],
      ['fake-nba', true],
      ['fake-ucl', false],
    ]);
    expect(await db.providerUsage.count()).toBe(0);
  });

  it('bootstrap API-Sports: 10 строк (8 футбол + 2 баскетбол), isTracked, currentSeason = null', async () => {
    const { ApiSportsProvider } = await import('./providers/apiSports');
    const api = new ApiSportsProvider({
      apiKey: 'k',
      fetch: (() => {
        throw new Error('no http');
      }) as never,
    });
    expect(await bootstrapDefaultCompetitions(db, api)).toBe(10);
    expect(await bootstrapDefaultCompetitions(db, api)).toBe(0);
    const rows = await db.competition.findMany();
    expect(rows.filter((r) => r.provider === 'api-sports:football')).toHaveLength(8);
    expect(rows.filter((r) => r.provider === 'api-sports:basketball')).toHaveLength(2);
    expect(rows.every((r) => r.isTracked && r.currentSeason === null)).toBe(true);
    expect(DEFAULT_COMPETITIONS['api-sports'].map((c) => c.externalId).sort()).toEqual(
      rows.map((r) => r.externalId).sort(),
    );
  });

  it('syncCompetition: импорт окна, метаданные, MatchSyncLog CREATED, 1 запрос, повтор идемпотентен', async () => {
    const c = await comp();
    await provider.setFixture('f-in', fixture({ stage: 'Regular Season - 28', venue: 'Arena' }));
    await provider.setFixture('f-old', fixture({ startsAt: at(-8 * DAY).toISOString() }));
    await provider.setFixture('f-far', fixture({ startsAt: at(31 * DAY).toISOString() }));
    await provider.setFixture('f-edge-lo', fixture({ startsAt: at(-7 * DAY).toISOString() }));
    await provider.setFixture('f-edge-hi', fixture({ startsAt: at(30 * DAY).toISOString() }));
    await provider.setFixture('f-other-season', fixture({ season: '2025' }));
    await provider.setFixture('f-other-comp', fixture({ competitionExternalId: 'fake-ucl' }));
    const r1 = await syncCompetition(db, provider, clock, c, { trigger: 'COMPETITION_SYNC' });
    expect(r1.created).toBe(3);
    expect((await db.providerUsage.findFirstOrThrow()).requests).toBe(1);
    const m = await db.match.findUniqueOrThrow({
      where: { provider_externalId: { provider: 'fake', externalId: 'f-in' } },
    });
    expect(m).toMatchObject({
      competitionId: c.id,
      season: '2026',
      stage: 'Regular Season - 28',
      venue: 'Arena',
      providerStatus: 'SCHEDULED',
    });
    expect(m.providerSyncedAt?.toISOString()).toBe(T0.toISOString());
    const logs = await db.matchSyncLog.findMany({ where: { matchId: m.id } });
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ kind: 'CREATED', trigger: 'COMPETITION_SYNC' });
    expect((logs[0]!.changes as Record<string, unknown>).stage).toEqual({
      from: null,
      to: 'Regular Season - 28',
    });
    const comp1 = await db.competition.findUniqueOrThrow({ where: { id: c.id } });
    expect(comp1.lastSyncedAt?.toISOString()).toBe(T0.toISOString());
    expect(comp1.lastSyncError).toBeNull();

    const logCount = await db.matchSyncLog.count();
    const r2 = await syncCompetition(db, provider, clock, c, { trigger: 'COMPETITION_SYNC' });
    expect(r2).toMatchObject({ created: 0, updated: 0 });
    expect(await db.match.count()).toBe(3);
    expect(await db.matchSyncLog.count()).toBe(logCount);
  });

  it('синк пишет MatchSyncLog только при реальном изменении; изменение одного снимка — не updated', async () => {
    const c = await comp();
    await provider.setFixture('f1', fixture());
    await syncCompetition(db, provider, clock, c, { trigger: 'COMPETITION_SYNC' });
    // Провайдер перестал сообщать время (startsAt = null): меняется только снимок provider*.
    await provider.setFixture('f1', fixture({ startsAt: null, status: 'SCHEDULED' }));
    const r = await runSyncIteration(db, provider, clock, { trigger: 'LIVE_SYNC' });
    expect(r.updated).toBe(0);
    const m = await db.match.findFirstOrThrow();
    expect(m.providerStartsAt).toBeNull();
    expect(await db.matchSyncLog.count()).toBe(1);
  });

  it('синк знаком: статус LIVE → updated + запись UPDATED (changes from/to)', async () => {
    const c = await comp();
    await provider.setFixture('f1', fixture());
    await syncCompetition(db, provider, clock, c, { trigger: 'DAILY_IMPORT' });
    await provider.setFixture('f1', fixture({ status: 'LIVE', homeScore: 1, awayScore: 0 }));
    const r = await runSyncIteration(db, provider, clock, { trigger: 'LIVE_SYNC' });
    expect(r.updated).toBe(1);
    const log = await db.matchSyncLog.findFirstOrThrow({ where: { kind: 'UPDATED' } });
    expect(log.trigger).toBe('LIVE_SYNC');
    expect(log.changes).toMatchObject({
      status: { from: 'SCHEDULED', to: 'LIVE' },
      homeScore: { from: null, to: 1 },
    });
  });

  it('override: игровые поля не меняются, снимок и метаданные обновляются, лога нет', async () => {
    const c = await comp();
    await provider.setFixture('f1', fixture());
    await syncCompetition(db, provider, clock, c, { trigger: 'DAILY_IMPORT' });
    const m0 = await db.match.findFirstOrThrow();
    const admin = await db.user.create({ data: { email: 'a@x.test', role: 'ADMIN' } });
    await db.match.update({
      where: { id: m0.id },
      data: {
        status: 'FINISHED',
        winner: 'AWAY',
        homeScore: 0,
        awayScore: 1,
        overriddenBy: admin.id,
        overriddenAt: T0,
      },
    });
    await provider.setFixture(
      'f1',
      fixture({ status: 'FINISHED', winner: 'HOME', homeScore: 2, awayScore: 0, stage: 'Final' }),
    );
    const r = await syncCompetition(db, provider, clock, c, { trigger: 'DAILY_IMPORT' });
    expect(r).toMatchObject({ created: 0, updated: 0, skippedOverridden: 1 });
    const m = await db.match.findUniqueOrThrow({ where: { id: m0.id } });
    expect(m).toMatchObject({
      status: 'FINISHED',
      winner: 'AWAY',
      homeScore: 0,
      awayScore: 1,
      stage: 'Final',
      providerStatus: 'FINISHED',
      providerWinner: 'HOME',
      providerHomeScore: 2,
    });
    expect(m.overriddenAt?.toISOString()).toBe(T0.toISOString());
    expect(await db.matchSyncLog.count()).toBe(1); // только CREATED
  });

  it('SETTLED-раунд и отменённый синком матч: skippedLocked, снимок обновляется', async () => {
    const c = await comp();
    const t = await mkTournament({ status: 'RUNNING' });
    const round = await mkRound(t.id, { status: 'SETTLED', lockAt: at(-5 * H) });
    await mkMatch({
      source: 'API',
      provider: 'fake',
      externalId: 'in-settled',
      roundId: round.id,
      startsAt: at(-3 * H),
      status: 'FINISHED',
      winner: 'HOME',
    });
    await mkMatch({
      source: 'API',
      provider: 'fake',
      externalId: 'cancelled-by-sync',
      startsAt: at(DAY),
      status: 'CANCELLED',
    });
    await provider.setFixture(
      'in-settled',
      fixture({
        startsAt: at(-3 * H).toISOString(),
        status: 'FINISHED',
        winner: 'AWAY',
        homeScore: 0,
        awayScore: 1,
      }),
    );
    await provider.setFixture('cancelled-by-sync', fixture({ startsAt: at(DAY).toISOString() }));
    const r = await syncCompetition(db, provider, clock, c, { trigger: 'DAILY_IMPORT' });
    expect(r.skippedLocked).toBe(2);
    const m = await db.match.findFirstOrThrow({ where: { externalId: 'in-settled' } });
    expect(m).toMatchObject({ winner: 'HOME', providerWinner: 'AWAY', competitionId: c.id });
  });

  it('currentSeason = null: сезон берётся у провайдера и сохраняется; не сообщён — COMPETITION_SEASON_UNKNOWN', async () => {
    const c = await comp({ currentSeason: null });
    await expect(
      syncCompetition(db, provider, clock, c, { trigger: 'COMPETITION_SYNC' }),
    ).rejects.toMatchObject({ code: 'COMPETITION_SEASON_UNKNOWN' });
    await provider.setCompetition('fake-epl', {
      sport: 'FOOTBALL',
      type: 'LEAGUE',
      name: 'Seed Premier',
      currentSeason: '2027',
    });
    await provider.setFixture('f1', fixture({ season: '2027' }));
    const before = (await db.providerUsage.findFirst())?.requests ?? 0;
    const r = await syncCompetition(db, provider, clock, c, { trigger: 'COMPETITION_SYNC' });
    expect(r.created).toBe(1);
    expect((await db.competition.findUniqueOrThrow({ where: { id: c.id } })).currentSeason).toBe(
      '2027',
    );
    expect((await db.providerUsage.findFirstOrThrow()).requests - before).toBe(2);
  });

  it('квота исчерпана: матчи не меняются, lastSyncError = PROVIDER_QUOTA_EXHAUSTED', async () => {
    const c = await comp();
    await provider.setFixture('f1', fixture());
    await db.providerUsage.create({
      data: { provider: 'fake', day: new Date('2027-03-10T00:00:00Z'), requests: 80 },
    });
    await expect(
      syncCompetition(db, provider, clock, c, { trigger: 'COMPETITION_SYNC' }),
    ).rejects.toMatchObject({ name: 'QuotaExhaustedError' });
    expect(await db.match.count()).toBe(0);
    expect((await db.competition.findUniqueOrThrow({ where: { id: c.id } })).lastSyncError).toBe(
      'PROVIDER_QUOTA_EXHAUSTED',
    );
  });

  it('daily import: порядок lastSyncedAt ↑ (null первые), только tracked; повтор идемпотентен', async () => {
    const a = await comp({ externalId: 'fake-epl', lastSyncedAt: at(-2 * H) });
    const b = await comp({ externalId: 'fake-ucl', name: 'Cup', type: 'CUP', lastSyncedAt: null });
    await comp({ externalId: 'fake-off', name: 'Off', isTracked: false });
    await provider.setFixture('e1', fixture());
    await provider.setFixture('u1', fixture({ competitionExternalId: 'fake-ucl', league: 'Cup' }));
    const res = await runCompetitionsImport(db, provider, clock);
    expect(res.map((r) => r.id)).toEqual([b.id, a.id]);
    expect(res.every((r) => r.error === null)).toBe(true);
    expect(res.reduce((s, r) => s + r.created, 0)).toBe(2);
    expect(await db.adminAuditLog.count()).toBe(0);
    const again = await runCompetitionsImport(db, provider, clock);
    expect(again.every((r) => r.created === 0 && r.updated === 0)).toBe(true);
    expect(await db.match.count()).toBe(2);
  });

  it('daily import: квота исчерпана — остановка, необработанным PROVIDER_QUOTA_EXHAUSTED', async () => {
    const a = await comp({ externalId: 'c1', lastSyncedAt: null });
    const b = await comp({ externalId: 'c2', lastSyncedAt: at(-1 * H) });
    const c3 = await comp({ externalId: 'c3', lastSyncedAt: at(-2 * H) });
    // до лимита обычных операций (80) остаётся ровно 1 запрос
    await db.providerUsage.create({
      data: { provider: 'fake', day: new Date('2027-03-10T00:00:00Z'), requests: 79 },
    });
    const res = await runCompetitionsImport(db, provider, clock);
    expect(res.map((r) => [r.id, r.error])).toEqual([
      [a.id, null],
      [c3.id, 'PROVIDER_QUOTA_EXHAUSTED'],
      [b.id, 'PROVIDER_QUOTA_EXHAUSTED'],
    ]);
    const errs = await db.competition.findMany({ select: { id: true, lastSyncError: true } });
    expect(errs.find((e) => e.id === a.id)?.lastSyncError).toBeNull();
    expect(errs.find((e) => e.id === b.id)?.lastSyncError).toBe('PROVIDER_QUOTA_EXHAUSTED');
  });

  it('daily import: сбой провайдера одного соревнования не останавливает остальные', async () => {
    const bad = await comp({ externalId: 'bad', lastSyncedAt: null });
    const ok = await comp({ externalId: 'good', lastSyncedAt: at(-H) });
    const real = provider.fetchCompetitionFixtures.bind(provider);
    provider.fetchCompetitionFixtures = async (q, o) => {
      if (q.competitionExternalId === 'bad') {
        const { ProviderError } = await import('./providers/types');
        throw new ProviderError('boom');
      }
      return real(q, o);
    };
    const res = await runCompetitionsImport(db, provider, clock);
    expect(res.map((r) => [r.id, r.error])).toEqual([
      [bad.id, 'PROVIDER_ERROR'],
      [ok.id, null],
    ]);
    expect((await db.competition.findUniqueOrThrow({ where: { id: bad.id } })).lastSyncError).toBe(
      'PROVIDER_ERROR',
    );
  });

  it('needsCompetitionsCatchUp: null или старше 24 ч по Clock; не tracked и чужой провайдер не считаются', async () => {
    expect(await needsCompetitionsCatchUp(db, provider, clock)).toBe(false);
    await comp({ externalId: 'x1', lastSyncedAt: at(-23 * H) });
    expect(await needsCompetitionsCatchUp(db, provider, clock)).toBe(false);
    await comp({ externalId: 'x2', isTracked: false, lastSyncedAt: null });
    await comp({ externalId: 'x3', provider: 'api-sports:football', lastSyncedAt: null });
    expect(await needsCompetitionsCatchUp(db, provider, clock)).toBe(false);
    clock.set(at(2 * H));
    expect(await needsCompetitionsCatchUp(db, provider, clock)).toBe(true);
    clock.set(T0);
    await comp({ externalId: 'x4', lastSyncedAt: null });
    expect(await needsCompetitionsCatchUp(db, provider, clock)).toBe(true);
  });
});
