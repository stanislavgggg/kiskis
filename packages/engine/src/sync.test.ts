import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  FakeSportsProvider,
  type FakeFixtureInput,
  type FakeProviderStore,
} from './providers/fake';
import type { ProviderFixture } from './providers/types';
import { runSyncIteration, syncFixtures, syncTrackedMatches } from './sync';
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

const clock = new FakeClock(T0);
const fx = (over: Partial<ProviderFixture> = {}): ProviderFixture => ({
  provider: 'fake',
  externalId: 'e1',
  sport: 'FOOTBALL',
  league: 'L',
  home: 'A',
  away: 'B',
  startsAt: at(5 * H),
  status: 'SCHEDULED',
  ...over,
});
const get = (externalId = 'e1') =>
  db.match.findUniqueOrThrow({ where: { provider_externalId: { provider: 'fake', externalId } } });
const create = { create: true, trigger: 'SIMULATOR', clock } as const;

describe.skipIf(!hasDb)('syncFixtures', () => {
  beforeEach(resetDb);
  afterAll(() => db.$disconnect());

  it('создаёт матч (source API), повторный синк не дублирует и ничего не меняет', async () => {
    const r1 = await syncFixtures(db, [fx()], create);
    expect(r1).toMatchObject({ created: 1, updated: 0 });
    const m = await get();
    expect(m).toMatchObject({
      source: 'API',
      provider: 'fake',
      status: 'SCHEDULED',
      roundId: null,
    });
    const r2 = await syncFixtures(db, [fx()], create);
    expect(r2).toMatchObject({ created: 0, updated: 0, skippedOverridden: 0, skippedLocked: 0 });
    expect(await db.match.count()).toBe(1);
    expect(await get()).toEqual(m);
  });

  it('дубли в одном пакете: один матч', async () => {
    const r = await syncFixtures(db, [fx(), fx()], create);
    expect(r.created).toBe(1);
    expect(await db.match.count()).toBe(1);
  });

  it('параллельные синки одного матча не падают и не дублируют', async () => {
    await Promise.all([1, 2, 3].map(() => syncFixtures(db, [fx()], create)));
    expect(await db.match.count()).toBe(1);
  });

  it('create=false не создаёт новые матчи', async () => {
    expect(
      await syncFixtures(db, [fx()], { create: false, trigger: 'SIMULATOR', clock }),
    ).toMatchObject({ created: 0 });
    expect(await db.match.count()).toBe(0);
  });

  it('обновляет результат: FINISHED с winner и счётом; повтор — без изменений', async () => {
    await syncFixtures(db, [fx()], create);
    const fin = fx({ status: 'FINISHED', winner: 'DRAW', homeScore: 1, awayScore: 1 });
    expect(await syncFixtures(db, [fin], create)).toMatchObject({ updated: 1 });
    expect(await get()).toMatchObject({
      status: 'FINISHED',
      winner: 'DRAW',
      homeScore: 1,
      awayScore: 1,
      overriddenAt: null,
      overriddenBy: null,
    });
    expect(await syncFixtures(db, [fin], create)).toMatchObject({ updated: 0 });
  });

  it('не трогает матч с overriddenAt', async () => {
    await syncFixtures(db, [fx()], create);
    await db.match.update({
      where: { provider_externalId: { provider: 'fake', externalId: 'e1' } },
      data: { status: 'FINISHED', winner: 'HOME', overriddenAt: T0, overriddenBy: 'admin' },
    });
    const r = await syncFixtures(
      db,
      [fx({ status: 'FINISHED', winner: 'AWAY', homeScore: 0, awayScore: 2 })],
      create,
    );
    expect(r).toMatchObject({ updated: 0, skippedOverridden: 1 });
    expect(await get()).toMatchObject({ winner: 'HOME', homeScore: null, overriddenBy: 'admin' });
  });

  it('не трогает матчи SETTLED-раундов', async () => {
    const t = await mkTournament();
    const round = await mkRound(t.id, { status: 'SETTLED' });
    await mkMatch({
      roundId: round.id,
      provider: 'fake',
      externalId: 'e1',
      source: 'API',
      status: 'FINISHED',
      winner: 'HOME',
    });
    const r = await syncFixtures(
      db,
      [fx({ status: 'FINISHED', winner: 'AWAY', homeScore: 0, awayScore: 1 })],
      create,
    );
    expect(r).toMatchObject({ updated: 0, skippedLocked: 1 });
    expect((await get()).winner).toBe('HOME');
  });

  it('CANCELLED по синку — окончательно: дальше синк матч не меняет', async () => {
    await syncFixtures(db, [fx()], create);
    expect(await syncFixtures(db, [fx({ status: 'ABANDONED' })], create)).toMatchObject({
      updated: 1,
    });
    expect((await get()).status).toBe('CANCELLED');
    const r = await syncFixtures(db, [fx({ status: 'LIVE' })], create);
    expect(r).toMatchObject({ updated: 0, skippedLocked: 1 });
    expect((await get()).status).toBe('CANCELLED');
  });

  it('все матчи раунда отменены синком → needsAdminDecision', async () => {
    const t = await mkTournament();
    const round = await mkRound(t.id);
    await mkMatch({ roundId: round.id, provider: 'fake', externalId: 'e1', source: 'API' });
    await mkMatch({ roundId: round.id, provider: 'fake', externalId: 'e2', source: 'API' });
    await syncFixtures(db, [fx({ status: 'CANCELLED' })], create);
    expect((await db.round.findUniqueOrThrow({ where: { id: round.id } })).needsAdminDecision).toBe(
      false,
    );
    await syncFixtures(db, [fx({ externalId: 'e2', status: 'CANCELLED' })], create);
    expect((await db.round.findUniqueOrThrow({ where: { id: round.id } })).needsAdminDecision).toBe(
      true,
    );
  });

  describe('postponed / suspended (SPEC §9 п.8)', () => {
    async function inRound(lockAt: Date) {
      const t = await mkTournament();
      const round = await mkRound(t.id, { lockAt });
      await mkMatch({
        roundId: round.id,
        provider: 'fake',
        externalId: 'e1',
        source: 'API',
        startsAt: at(5 * H),
      });
      return round;
    }

    it('перенос в пределах 48 ч: SCHEDULED, новое время, originalStartsAt сохранён', async () => {
      await inRound(at(2 * H));
      const nu = at(5 * H + 30 * H);
      await syncFixtures(db, [fx({ status: 'POSTPONED', startsAt: nu })], create);
      const m = await get();
      expect(m).toMatchObject({ status: 'SCHEDULED' });
      expect(m.startsAt).toEqual(nu);
      expect(m.originalStartsAt).toEqual(at(5 * H));
      // повтор идемпотентен
      expect(
        await syncFixtures(db, [fx({ status: 'POSTPONED', startsAt: nu })], create),
      ).toMatchObject({ updated: 0 });
    });

    it('граница ровно 48 ч — перенос; больше — CANCELLED; время неизвестно — CANCELLED', async () => {
      await inRound(at(2 * H));
      await syncFixtures(db, [fx({ status: 'SUSPENDED', startsAt: at(5 * H + 48 * H) })], create);
      expect((await get()).status).toBe('SCHEDULED');

      await resetDb();
      await inRound(at(2 * H));
      await syncFixtures(
        db,
        [fx({ status: 'POSTPONED', startsAt: new Date(at(5 * H + 48 * H).getTime() + 1) })],
        create,
      );
      expect((await get()).status).toBe('CANCELLED');

      await resetDb();
      await inRound(at(2 * H));
      await syncFixtures(db, [fx({ status: 'POSTPONED', startsAt: null })], create);
      expect((await get()).status).toBe('CANCELLED');
    });

    it('новое время раньше lockAt раунда → needsAdminDecision', async () => {
      const round = await inRound(at(40 * H));
      await syncFixtures(db, [fx({ status: 'POSTPONED', startsAt: at(20 * H) })], create);
      expect(
        (await db.round.findUniqueOrThrow({ where: { id: round.id } })).needsAdminDecision,
      ).toBe(true);
    });

    it('новое время позже lockAt — раунд не помечается', async () => {
      const round = await inRound(at(2 * H));
      await syncFixtures(db, [fx({ status: 'POSTPONED', startsAt: at(20 * H) })], create);
      expect(
        (await db.round.findUniqueOrThrow({ where: { id: round.id } })).needsAdminDecision,
      ).toBe(false);
    });

    it('новый матч с postponed без времени не создаётся', async () => {
      expect(
        await syncFixtures(db, [fx({ status: 'POSTPONED', startsAt: null })], create),
      ).toMatchObject({ created: 0 });
      expect(await db.match.count()).toBe(0);
    });
  });
});

describe.skipIf(!hasDb)('runSyncIteration / syncTrackedMatches (fake provider)', () => {
  const sample: FakeFixtureInput = {
    sport: 'FOOTBALL',
    league: 'L',
    home: 'A',
    away: 'B',
    startsAt: at(5 * H).toISOString(),
    status: 'SCHEDULED',
  };
  beforeEach(async () => {
    await resetDb();
    clock.set(T0);
  });

  it('на fake: создаёт матчи из Redis, затем обновляет; counts как в API_CONTRACT §7', async () => {
    const provider = new FakeSportsProvider('preview', new MemStore());
    await provider.setFixture('e1', sample);
    const r1 = await runSyncIteration(db, provider, clock, { createFromWindow: true });
    expect(r1).toMatchObject({ created: 1, updated: 0, skippedOverridden: 0, skippedLocked: 0 });
    await provider.setFixture('e1', {
      ...sample,
      status: 'FINISHED',
      winner: 'HOME',
      homeScore: 2,
      awayScore: 0,
    });
    const r2 = await runSyncIteration(db, provider, clock, { createFromWindow: true });
    expect(r2).toMatchObject({ created: 0, updated: 1 });
    expect(await get()).toMatchObject({ status: 'FINISHED', winner: 'HOME' });
    const r3 = await runSyncIteration(db, provider, clock, { createFromWindow: true });
    expect(r3).toMatchObject({ created: 0, updated: 0 });
  });

  it('без createFromWindow (реальный провайдер) новые матчи не создаются', async () => {
    const provider = new FakeSportsProvider('preview', new MemStore());
    await provider.setFixture('e1', sample);
    expect(await runSyncIteration(db, provider, clock)).toMatchObject({ created: 0 });
    expect(await db.match.count()).toBe(0);
  });

  it('syncTrackedMatches не трогает матчи чужого провайдера, ручные и override', async () => {
    const provider = new FakeSportsProvider('preview', new MemStore());
    await provider.setFixture('e1', { ...sample, status: 'LIVE' });
    await provider.setFixture('m1', { ...sample, status: 'LIVE' });
    await mkMatch({ provider: 'api-sports:football', externalId: 'e1', source: 'API' });
    await mkMatch({ source: 'MANUAL' });
    await mkMatch({
      provider: 'fake',
      externalId: 'm1',
      source: 'API',
      overriddenAt: T0,
      overriddenBy: 'admin',
    });
    const r = await syncTrackedMatches(db, provider, clock);
    // override опрашивается только ради снимка провайдера (GGG-117): игровые поля не меняются
    expect(r).toMatchObject({ updated: 0, skippedOverridden: 1 });
    expect((await db.match.findMany({ where: { status: 'LIVE' } })).length).toBe(0);
  });
});

describe.skipIf(!hasDb)('синк живых матчей: снимок у матчей с override (GGG-117)', () => {
  beforeEach(resetDb);
  afterAll(() => db.$disconnect());

  it('матч с override опрашивается: игровые поля не меняются, снимок обновляется, лога нет', async () => {
    const store = new MemStore();
    const provider = new FakeSportsProvider('preview', store);
    const admin = await db.user.create({ data: { email: 'a@x.test', role: 'ADMIN' } });
    const m = await mkMatch({
      source: 'API',
      provider: 'fake',
      externalId: 'ov',
      startsAt: at(5 * H),
      status: 'FINISHED',
      winner: 'AWAY',
      homeScore: 0,
      awayScore: 1,
      overriddenBy: admin.id,
      overriddenAt: T0,
    });
    await provider.setFixture('ov', {
      sport: 'FOOTBALL',
      league: 'League',
      home: 'H',
      away: 'A',
      startsAt: at(5 * H).toISOString(),
      status: 'FINISHED',
      winner: 'HOME',
      homeScore: 2,
      awayScore: 0,
    });
    const r = await syncTrackedMatches(db, provider, clock);
    expect(r).toMatchObject({ updated: 0, skippedOverridden: 1 });
    expect(await db.match.findUniqueOrThrow({ where: { id: m.id } })).toMatchObject({
      status: 'FINISHED',
      winner: 'AWAY',
      providerStatus: 'FINISHED',
      providerWinner: 'HOME',
      providerHomeScore: 2,
    });
    expect(await db.matchSyncLog.count()).toBe(0);
    // повтор — снимок не меняется, providerSyncedAt не трогается
    const before = (await db.match.findUniqueOrThrow({ where: { id: m.id } })).providerSyncedAt;
    clock.set(at(H));
    await syncTrackedMatches(db, provider, clock);
    expect((await db.match.findUniqueOrThrow({ where: { id: m.id } })).providerSyncedAt).toEqual(
      before,
    );
    clock.set(T0);
  });
});
