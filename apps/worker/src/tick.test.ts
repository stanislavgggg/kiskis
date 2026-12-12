import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { PrismaClient } from '@kiskis/db';
import type { Clock } from '@kiskis/shared';
import {
  COMPETITIONS_IMPORT_JOB,
  COMPETITION_SYNC_NOW_JOB,
  onWorkerStart,
  processJob,
  runSync,
  runTick,
  SYNC_JOB,
  TICK_JOB,
  TICK_QUEUE,
  type WorkerDeps,
} from './tick';

const hasDb = Boolean(process.env.DATABASE_URL);
const db = new PrismaClient();
const T0 = new Date('2027-03-10T12:00:00.000Z');
const H = 3_600_000;
const at = (ms: number) => new Date(T0.getTime() + ms);

class TestClock implements Clock {
  refreshed = 0;
  constructor(public t = T0) {}
  now() {
    return new Date(this.t);
  }
}

function deps(clock: TestClock, over: Partial<WorkerDeps> = {}): WorkerDeps {
  return {
    db,
    clock,
    refreshClock: async () => {
      clock.refreshed++;
    },
    appEnv: 'development',
    provider: null,
    ...over,
  };
}

it('имена очереди и задач', () => {
  expect([TICK_QUEUE, TICK_JOB, SYNC_JOB]).toEqual(['tick', 'tick', 'sync']);
});

describe.skipIf(!hasDb)('worker tick / sync', () => {
  beforeEach(async () => {
    await db.$executeRawUnsafe(
      'TRUNCATE "AdminAuditLog","Prediction","Payout","Entry","Match","Round","Tournament","User" RESTART IDENTITY CASCADE',
    );
  });
  afterAll(() => db.$disconnect());

  async function fixture() {
    const t = await db.tournament.create({
      data: {
        slug: 't',
        name: 'T',
        sport: 'FOOTBALL',
        prizePool: '100.00',
        startAt: T0,
        endAt: at(99 * H),
        status: 'OPEN',
      },
    });
    const round = await db.round.create({
      data: { tournamentId: t.id, index: 1, lockAt: at(2 * H) },
    });
    const m = await db.match.create({
      data: {
        roundId: round.id,
        source: 'MANUAL',
        sport: 'FOOTBALL',
        league: 'L',
        home: 'A',
        away: 'B',
        startsAt: at(3 * H),
      },
    });
    const mk = async (pick: 'HOME' | 'AWAY') => {
      const u = await db.user.create({ data: { email: `${pick}${Math.random()}@x.test` } });
      const e = await db.entry.create({ data: { userId: u.id, tournamentId: t.id } });
      await db.prediction.create({ data: { entryId: e.id, matchId: m.id, pick } });
      return e;
    };
    return { t, round, m, win: await mk('HOME'), lose: await mk('AWAY') };
  }

  it('тик по Clock: до lockAt ничего, после — LOCKED, после результата — расчёт и победитель', async () => {
    const f = await fixture();
    const clock = new TestClock(at(2 * H - 1000));
    const d = deps(clock);

    expect(await runTick(d)).toEqual({ locked: [], settled: [] });
    expect(clock.refreshed).toBe(1);

    clock.t = at(2 * H + 1000);
    const r = await runTick(d);
    expect(r.locked).toHaveLength(1);
    expect(r.settled).toHaveLength(0); // матч ещё не FINISHED
    expect((await db.tournament.findUniqueOrThrow({ where: { id: f.t.id } })).status).toBe(
      'RUNNING',
    );

    await db.match.update({
      where: { id: f.m.id },
      data: { status: 'FINISHED', winner: 'HOME', homeScore: 1, awayScore: 0 },
    });
    const r2 = await runTick(d);
    expect(r2.settled).toHaveLength(1);
    expect((await db.entry.findUniqueOrThrow({ where: { id: f.win.id } })).status).toBe('WINNER');
    expect((await db.entry.findUniqueOrThrow({ where: { id: f.lose.id } })).status).toBe(
      'ELIMINATED',
    );
    expect((await db.tournament.findUniqueOrThrow({ where: { id: f.t.id } })).status).toBe(
      'FINISHED',
    );

    // повторный тик — идемпотентен
    const snap = await db.entry.findMany({ orderBy: { id: 'asc' } });
    expect(await runTick(d)).toEqual({ locked: [], settled: [] });
    expect(await db.entry.findMany({ orderBy: { id: 'asc' } })).toEqual(snap);
  });

  it('processJob направляет tick/sync; sync без провайдера — no-op; неизвестный job — undefined', async () => {
    const d = deps(new TestClock());
    expect(await processJob(d, { name: TICK_JOB, id: '1' })).toEqual({ locked: [], settled: [] });
    expect(await processJob(d, { name: SYNC_JOB, id: '2' })).toBeNull();
    expect(await runSync(d)).toBeNull();
    expect(await processJob(d, { name: 'other', id: '3' })).toBeUndefined();
  });
});

describe.skipIf(!hasDb)('worker: автоподтягивание соревнований (GGG-117)', () => {
  const store = (() => {
    const h = new Map<string, Map<string, string>>();
    return {
      hget: async (k: string, f: string) => h.get(k)?.get(f) ?? null,
      hset: async (k: string, f: string, v: string) => {
        const m = h.get(k) ?? new Map<string, string>();
        m.set(f, v);
        h.set(k, m);
        return 1;
      },
      hgetall: async (k: string) => Object.fromEntries(h.get(k) ?? []),
      del: async (k: string) => {
        h.clear();
        return k ? 1 : 0;
      },
    };
  })();
  const clock = new TestClock();

  async function mkDeps() {
    const [{ FakeSportsProvider, DbQuotaGate }] = await Promise.all([import('@kiskis/engine')]);
    const provider = new FakeSportsProvider(
      'preview',
      store,
      undefined,
      new DbQuotaGate(db, clock, { budget: 100, reserve: 20 }),
    );
    return { provider, d: deps(clock, { appEnv: 'preview', provider }) };
  }

  beforeEach(async () => {
    await db.$executeRawUnsafe(
      'TRUNCATE "AdminAuditLog","Prediction","Payout","Entry","Match","MatchSyncLog","Competition","ProviderUsage","Round","Tournament","User" RESTART IDENTITY CASCADE',
    );
    await store.del('x');
    clock.t = T0;
  });
  afterAll(() => db.$disconnect());

  it('имена задач и расписание — константы shared', async () => {
    const { COMPETITIONS_IMPORT_JOB, COMPETITION_SYNC_NOW_JOB, COMPETITIONS_IMPORT_CRON } =
      await import('@kiskis/shared');
    expect([COMPETITIONS_IMPORT_JOB, COMPETITION_SYNC_NOW_JOB, COMPETITIONS_IMPORT_CRON]).toEqual([
      'competitions-import',
      'competition-sync-now',
      '0 3 * * *',
    ]);
  });

  it('старт воркера: набор по умолчанию создан, догоняющий запуск нужен; после импорта — нет', async () => {
    const { provider, d } = await mkDeps();
    expect(await onWorkerStart(d)).toBe(true);
    expect(await db.competition.count()).toBe(3);
    expect(await db.providerUsage.count()).toBe(0); // bootstrap без запросов к провайдеру
    await provider.setFixture('f1', {
      sport: 'FOOTBALL',
      league: 'Seed Premier',
      home: 'A',
      away: 'B',
      startsAt: at(24 * H).toISOString(),
      status: 'SCHEDULED',
      competitionExternalId: 'fake-epl',
      season: '2026',
    });
    await provider.setCompetition('fake-epl', {
      sport: 'FOOTBALL',
      type: 'LEAGUE',
      name: 'Seed Premier',
      currentSeason: '2026',
    });
    await provider.setCompetition('fake-ucl', {
      sport: 'FOOTBALL',
      type: 'CUP',
      name: 'Cup',
      currentSeason: '2026',
    });
    await provider.setCompetition('fake-nba', {
      sport: 'BASKETBALL',
      type: 'LEAGUE',
      name: 'NBA',
      currentSeason: '2026-2027',
    });
    const res = await processJob(d, { name: COMPETITIONS_IMPORT_JOB, id: '1' });
    expect(res).toHaveLength(3);
    expect(await db.match.count()).toBe(1);
    expect(await onWorkerStart(d)).toBe(false); // все синхронизированы < 24 ч назад
    clock.t = at(25 * H);
    expect(await onWorkerStart(d)).toBe(true); // по Clock прошло > 24 ч
  });

  it('повторный импорт в те же сутки ничего не меняет (идемпотентность)', async () => {
    const { provider, d } = await mkDeps();
    await onWorkerStart(d);
    await provider.setFixture('f1', {
      sport: 'FOOTBALL',
      league: 'Seed Premier',
      home: 'A',
      away: 'B',
      startsAt: at(24 * H).toISOString(),
      status: 'SCHEDULED',
      competitionExternalId: 'fake-epl',
      season: '2026',
    });
    await db.competition.updateMany({ data: { currentSeason: '2026' } });
    await processJob(d, { name: COMPETITIONS_IMPORT_JOB, id: '1' });
    const logs = await db.matchSyncLog.count();
    const again = (await processJob(d, { name: COMPETITIONS_IMPORT_JOB, id: '2' })) as {
      created: number;
      updated: number;
    }[];
    expect(again.every((r) => r.created === 0 && r.updated === 0)).toBe(true);
    expect(await db.matchSyncLog.count()).toBe(logs);
    expect(await db.adminAuditLog.count()).toBe(0);
  });

  it('sync-now: импорт одного соревнования; без провайдера и без id — no-op', async () => {
    const { provider, d } = await mkDeps();
    await onWorkerStart(d);
    const epl = await db.competition.findFirstOrThrow({ where: { externalId: 'fake-epl' } });
    await db.competition.update({ where: { id: epl.id }, data: { currentSeason: '2026' } });
    await provider.setFixture('f1', {
      sport: 'FOOTBALL',
      league: 'Seed Premier',
      home: 'A',
      away: 'B',
      startsAt: at(24 * H).toISOString(),
      status: 'SCHEDULED',
      competitionExternalId: 'fake-epl',
      season: '2026',
    });
    const res = (await processJob(d, {
      name: COMPETITION_SYNC_NOW_JOB,
      id: '1',
      data: { competitionId: epl.id },
    })) as { created: number };
    expect(res.created).toBe(1);
    expect(await processJob(d, { name: COMPETITION_SYNC_NOW_JOB, id: '2', data: {} })).toBeNull();
    const noProvider = deps(clock, { provider: null });
    expect(await processJob(noProvider, { name: COMPETITIONS_IMPORT_JOB, id: '3' })).toBeNull();
    expect(await onWorkerStart(noProvider)).toBe(false);
  });

  it('квота исчерпана: синк живых матчей пропускает итерацию (quotaExhausted), импорт — PROVIDER_QUOTA_EXHAUSTED', async () => {
    const { d } = await mkDeps();
    await onWorkerStart(d);
    await db.providerUsage.create({
      data: { provider: 'fake', day: new Date('2027-03-10T00:00:00Z'), requests: 100 },
    });
    const logs: string[] = [];
    d.log = (m) => logs.push(m);
    await db.match.create({
      data: {
        source: 'API',
        provider: 'fake',
        externalId: 'k1',
        sport: 'FOOTBALL',
        league: 'L',
        home: 'A',
        away: 'B',
        startsAt: at(2 * H),
      },
    });
    const sync = await runSync(d);
    expect(sync?.quotaExhausted).toBe(true);
    expect(logs.some((m) => m.includes('quota'))).toBe(true);
    const imp = (await processJob(d, { name: COMPETITIONS_IMPORT_JOB, id: '1' })) as {
      error: string | null;
    }[];
    expect(imp.every((r) => r.error === 'PROVIDER_QUOTA_EXHAUSTED')).toBe(true);
  });
});
