import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { PrismaClient } from '@kiskis/db';
import type { Clock } from '@kiskis/shared';
import {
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

  it('live: тик публикует round-сигнал ровно один раз на изменение; повторный тик и сбой публикации — без эффекта', async () => {
    const f = await fixture();
    const clock = new TestClock(at(2 * H - 1000));
    const sent: { tournamentId: string | null; kind: string }[] = [];
    const d = deps(clock, {
      publishLive: async (m) => {
        sent.push(m);
      },
    });
    await runTick(d);
    expect(sent).toEqual([]); // до lockAt ничего не изменилось
    clock.t = at(2 * H + 1000);
    await runTick(d);
    expect(sent).toEqual([{ tournamentId: f.t.id, kind: 'round' }]); // LOCKED
    await runTick(d);
    expect(sent).toHaveLength(1); // повторный тик идемпотентен — без двойных событий
    await db.match.update({
      where: { id: f.m.id },
      data: { status: 'FINISHED', winner: 'HOME', homeScore: 1, awayScore: 0 },
    });
    await runTick(d);
    expect(sent).toHaveLength(2); // расчёт
    const failing = deps(clock, {
      publishLive: async () => {
        throw new Error('redis down');
      },
    });
    await expect(runTick(failing)).resolves.toEqual({ locked: [], settled: [] });
  });

  it('processJob направляет tick/sync; sync без провайдера — no-op; неизвестный job — undefined', async () => {
    const d = deps(new TestClock());
    expect(await processJob(d, { name: TICK_JOB, id: '1' })).toEqual({ locked: [], settled: [] });
    expect(await processJob(d, { name: SYNC_JOB, id: '2' })).toBeNull();
    expect(await runSync(d)).toBeNull();
    expect(await processJob(d, { name: 'other', id: '3' })).toBeUndefined();
  });
});
