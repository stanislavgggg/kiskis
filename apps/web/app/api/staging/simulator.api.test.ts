import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { User } from '@kiskis/db';
import { FakeSportsProvider, type FakeProviderStore } from '@kiskis/engine';
import { setTestDeps, type Deps, type SimulatorControl } from '@/server/deps';
import * as dashboard from '../admin/dashboard/route';
import * as clock from './simulator/clock/route';
import * as clockReset from './simulator/clock/reset/route';
import * as result from './simulator/matches/[id]/result/route';
import * as settle from './simulator/rounds/[roundId]/settle/route';
import * as fixtures from './simulator/provider/fixtures/[externalId]/route';
import * as providerSync from './simulator/provider/sync/route';
import * as seedRoute from './simulator/seed/route';
import * as loginAs from './simulator/login-as/route';
import {
  FakeClock,
  H,
  T0,
  auditRows,
  call,
  db,
  expectError,
  hasDb,
  mkAdmin,
  mkEntry,
  mkGame,
  mkUser,
  resetDb,
} from '@/server/testing/db';

type Handler = Parameters<typeof call>[0];

/** Все 8 путей контракта §7: [название, handler, метод, корректное тело]. */
const ENDPOINTS: [string, Handler, string, unknown, Record<string, string>][] = [
  ['clock', clock.POST, 'POST', { shiftSeconds: 60 }, {}],
  ['clock/reset', clockReset.POST, 'POST', undefined, {}],
  ['matches/:id/result', result.POST, 'POST', { status: 'CANCELLED' }, { id: 'x' }],
  ['rounds/:roundId/settle', settle.POST, 'POST', undefined, { roundId: 'x' }],
  [
    'provider/fixtures/:externalId',
    fixtures.PUT,
    'PUT',
    {
      sport: 'FOOTBALL',
      league: 'L',
      home: 'H',
      away: 'A',
      startsAt: '2027-03-11T12:00:00.000Z',
      status: 'SCHEDULED',
    },
    { externalId: 'f' },
  ],
  ['provider/sync', providerSync.POST, 'POST', undefined, {}],
  ['seed', seedRoute.POST, 'POST', {}, {}],
  ['login-as', loginAs.POST, 'POST', { userId: 'x' }, {}],
];

class MemStore implements FakeProviderStore {
  h = new Map<string, Map<string, string>>();
  async hget(k: string, f: string) {
    return this.h.get(k)?.get(f) ?? null;
  }
  async hset(k: string, f: string, v: string) {
    if (!this.h.has(k)) this.h.set(k, new Map());
    this.h.get(k)!.set(f, v);
  }
  async hgetall(k: string) {
    return Object.fromEntries(this.h.get(k) ?? []);
  }
  async del(k: string) {
    this.h.delete(k);
  }
}

const fakeClock = new FakeClock(T0);
const getSession = vi.fn(async (req: Request) => req.headers.get('x-test-user'));
let ticks = 0;
let provider: FakeSportsProvider;

const control: SimulatorControl = {
  setNow: async (d) => fakeClock.set(d),
  shiftBy: async (ms) => fakeClock.set(new Date(fakeClock.now().getTime() + ms)),
  reset: async () => fakeClock.set(T0),
  enqueueTick: async () => {
    ticks++;
  },
};

function useDeps() {
  provider = new FakeSportsProvider('staging', new MemStore());
  const deps: Deps = {
    db,
    clock: fakeClock,
    getSessionUserId: getSession,
    getProvider: () => provider,
    simulator: control,
  };
  setTestDeps(deps);
}

afterEach(() => {
  vi.unstubAllEnvs();
  setTestDeps(null);
});

describe.skipIf(!hasDb)('simulator: доступ (BE-19)', () => {
  beforeEach(async () => {
    await resetDb();
    useDeps();
    getSession.mockClear();
  });

  const CLOSED_ENVS = ['development', 'production', 'prod', 'Staging', ''];
  for (const env of CLOSED_ENVS) {
    it.each(ENDPOINTS)(
      `APP_ENV="${env}": %s → 404 до проверки сессии`,
      async (_n, h, m, body, params) => {
        vi.stubEnv('APP_ENV', env);
        const admin = await mkAdmin();
        const noSession = await call(h, { method: m, body, params });
        await expectError(noSession, 404, 'NOT_FOUND');
        const asAdmin = await call(h, { method: m, body, params, user: admin.id });
        await expectError(asAdmin, 404, 'NOT_FOUND');
        expect(getSession).not.toHaveBeenCalled();
      },
    );
  }

  it.each(ENDPOINTS)('APP_ENV не задан: %s → 404', async (_n, h, m, body, params) => {
    vi.stubEnv('APP_ENV', undefined as unknown as string);
    delete process.env.APP_ENV;
    await expectError(await call(h, { method: m, body, params }), 404, 'NOT_FOUND');
    expect(getSession).not.toHaveBeenCalled();
  });

  for (const env of ['staging', 'preview']) {
    describe(`APP_ENV=${env}`, () => {
      beforeEach(() => vi.stubEnv('APP_ENV', env));

      it.each(ENDPOINTS)('%s: 401 без сессии', async (_n, h, m, body, params) => {
        await expectError(await call(h, { method: m, body, params }), 401, 'UNAUTHENTICATED');
      });

      it.each(ENDPOINTS)('%s: 403 для не-админа (роль — из БД)', async (_n, h, m, body, params) => {
        const player = await mkUser();
        await expectError(
          await call(h, { method: m, body, params, user: player.id }),
          403,
          'FORBIDDEN',
        );
      });

      it('админ получает доступ', async () => {
        const admin = await mkAdmin();
        const res = await call(clock.POST, {
          method: 'POST',
          body: { shiftSeconds: 60 },
          user: admin.id,
        });
        expect(res.status).toBe(200);
      });
    });
  }
});

describe.skipIf(!hasDb)('simulator: действия', () => {
  let adminId: string;
  beforeEach(async () => {
    await resetDb();
    useDeps();
    fakeClock.set(T0);
    ticks = 0;
    vi.stubEnv('APP_ENV', 'staging');
    vi.stubEnv('AUTH_SECRET', 'test-secret-test-secret-test-secret');
    adminId = (await mkAdmin()).id;
  });

  const post = (h: Handler, body?: unknown, params: Record<string, string> = {}) =>
    call(h, { method: 'POST', body, params, user: adminId });

  it('clock: now / shiftSeconds ставят tick; reset возвращает время', async () => {
    let res = await post(clock.POST, { now: '2027-04-01T00:00:00.000Z' });
    expect(await res.json()).toEqual({ now: '2027-04-01T00:00:00.000Z', tickEnqueued: true });
    res = await post(clock.POST, { shiftSeconds: 3600 });
    expect((await res.json()).now).toBe('2027-04-01T01:00:00.000Z');
    expect(ticks).toBe(2);
    res = await post(clockReset.POST);
    expect((await res.json()).now).toBe(T0.toISOString());
    await expectError(await post(clock.POST, { now: 'bad' }), 400, 'VALIDATION_ERROR');
    await expectError(
      await post(clock.POST, { now: T0.toISOString(), shiftSeconds: 1 }),
      400,
      'VALIDATION_ERROR',
    );
  });

  it('clock: сбой очереди не ломает сдвиг времени', async () => {
    const spy = vi.spyOn(control, 'enqueueTick').mockRejectedValueOnce(new Error('redis down'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await post(clock.POST, { shiftSeconds: 10 });
    expect(res.status).toBe(200);
    expect((await res.json()).tickEnqueued).toBe(false);
    spy.mockRestore();
  });

  it('matches/:id/result: FINISHED идёт через override (аудит via=simulator, overriddenBy = админ)', async () => {
    const { matches } = await mkGame({ matches: 1 });
    const m = matches[0]!;
    const res = await post(
      result.POST,
      { status: 'FINISHED', homeScore: 2, awayScore: 1 },
      { id: m.id },
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({
      status: 'FINISHED',
      winner: 'HOME',
      homeScore: 2,
      awayScore: 1,
      overriddenBy: adminId,
    });
    const rows = await auditRows({ action: 'MATCH_OVERRIDE' });
    expect(rows).toHaveLength(1);
    expect(rows[0]!.actorId).toBe(adminId);
    expect(rows[0]!.meta).toMatchObject({ via: 'simulator' });
    // идемпотентный повтор — без новой записи
    await post(result.POST, { status: 'FINISHED', homeScore: 2, awayScore: 1 }, { id: m.id });
    expect(await auditRows({ action: 'MATCH_OVERRIDE' })).toHaveLength(1);
  });

  it('matches/:id/result: CANCELLED идёт через cancel; валидация тела', async () => {
    const { matches } = await mkGame({ matches: 2 });
    const id = matches[0]!.id;
    expect((await post(result.POST, { status: 'CANCELLED' }, { id })).status).toBe(200);
    const rows = await auditRows({ action: 'MATCH_CANCEL' });
    expect(rows).toHaveLength(1);
    expect(rows[0]!.meta).toMatchObject({ via: 'simulator' });
    const other = matches[1]!.id;
    await expectError(
      await post(result.POST, { status: 'CANCELLED', winner: 'HOME' }, { id: other }),
      400,
      'VALIDATION_ERROR',
    );
    await expectError(
      await post(result.POST, { status: 'FINISHED' }, { id: other }),
      400,
      'VALIDATION_ERROR',
    );
    await expectError(
      await post(
        result.POST,
        { status: 'FINISHED', winner: 'AWAY', homeScore: 3, awayScore: 0 },
        { id: other },
      ),
      400,
      'VALIDATION_ERROR',
    );
    await expectError(
      await post(result.POST, { status: 'FINISHED', winner: 'DRAW' }, { id: 'nope' }),
      404,
      'NOT_FOUND',
    );
  });

  it('rounds/:id/settle: закрывает по Clock, считает; повтор ничего не меняет', async () => {
    const { tournament, round, matches } = await mkGame({ matches: 1 });
    const alive = await mkUser();
    const loser = await mkUser();
    const eA = await mkEntry(alive.id, tournament.id);
    const eL = await mkEntry(loser.id, tournament.id);
    await db.prediction.createMany({
      data: [
        { entryId: eA.id, matchId: matches[0]!.id, pick: 'HOME' },
        { entryId: eL.id, matchId: matches[0]!.id, pick: 'AWAY' },
      ],
    });
    await post(result.POST, { status: 'FINISHED', winner: 'HOME' }, { id: matches[0]!.id });
    // lockAt = T0+2h ещё не наступил → раунд не закрыт, расчёт пропущен
    let res = await post(settle.POST, undefined, { roundId: round.id });
    expect(await res.json()).toMatchObject({
      outcome: 'SKIPPED',
      skipReason: 'NOT_LOCKED',
      roundStatus: 'PENDING',
    });
    fakeClock.set(new Date(T0.getTime() + 3 * H));
    res = await post(settle.POST, undefined, { roundId: round.id });
    const first = await res.json();
    expect(first).toMatchObject({
      outcome: 'SETTLED',
      roundStatus: 'SETTLED',
      eliminatedEntryIds: [eL.id],
    });
    res = await post(settle.POST, undefined, { roundId: round.id });
    expect(await res.json()).toMatchObject({
      outcome: 'SKIPPED',
      skipReason: 'ALREADY_SETTLED',
      eliminatedEntryIds: [],
    });
    expect((await db.entry.findUniqueOrThrow({ where: { id: eL.id } })).status).toBe('ELIMINATED');
    expect((await db.entry.findUniqueOrThrow({ where: { id: eA.id } })).status).not.toBe(
      'ELIMINATED',
    );
    await expectError(await post(settle.POST, undefined, { roundId: 'nope' }), 404, 'NOT_FOUND');
  });

  it('provider: fixture → sync создаёт матч, повтор идемпотентен, override приоритетнее', async () => {
    const fx = {
      sport: 'FOOTBALL',
      league: 'Sim League',
      home: 'A',
      away: 'B',
      startsAt: new Date(T0.getTime() + 24 * H).toISOString(),
      status: 'SCHEDULED',
    };
    const put = () =>
      call(fixtures.PUT, {
        method: 'PUT',
        body: fx,
        params: { externalId: 'sim-1' },
        user: adminId,
      });
    expect((await put()).status).toBe(200);
    let res = await post(providerSync.POST);
    expect(await res.json()).toEqual({
      created: 1,
      updated: 0,
      skippedOverridden: 0,
      skippedLocked: 0,
    });
    res = await post(providerSync.POST);
    expect(await res.json()).toEqual({
      created: 0,
      updated: 0,
      skippedOverridden: 0,
      skippedLocked: 0,
    });

    const m = await db.match.findFirstOrThrow({ where: { externalId: 'sim-1' } });
    expect(m.provider).toBe('fake');
    await post(result.POST, { status: 'FINISHED', winner: 'HOME' }, { id: m.id });
    await call(fixtures.PUT, {
      method: 'PUT',
      body: { ...fx, status: 'FINISHED', winner: 'AWAY' },
      params: { externalId: 'sim-1' },
      user: adminId,
    });
    res = await post(providerSync.POST);
    expect(await res.json()).toMatchObject({ skippedOverridden: 1, updated: 0 });
    expect((await db.match.findUniqueOrThrow({ where: { id: m.id } })).winner).toBe('HOME');

    await expectError(
      await call(fixtures.PUT, {
        method: 'PUT',
        body: { ...fx, status: 'WAT' },
        params: { externalId: 'x' },
        user: adminId,
      }),
      400,
      'VALIDATION_ERROR',
    );
  });

  it('provider: без fake-провайдера (production-провайдер) — 404', async () => {
    setTestDeps({
      db,
      clock: fakeClock,
      getSessionUserId: getSession,
      getProvider: () => null,
      simulator: control,
    });
    await expectError(await post(providerSync.POST), 404, 'NOT_FOUND');
  });

  it('login-as: сессия не-админа; админ — 403; нет пользователя — 404', async () => {
    const player = await mkUser();
    const res = await post(loginAs.POST, { userId: player.id });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ userId: player.id });
    const cookie = res.headers.get('set-cookie')!;
    const m = /^(authjs\.session-token)=([^;]+);/.exec(cookie);
    expect(m).not.toBeNull();
    expect(cookie).toContain('HttpOnly');
    expect(cookie).not.toContain('Secure');
    const { decode } = await import('next-auth/jwt');
    const token = await decode({ token: m![2]!, secret: process.env.AUTH_SECRET!, salt: m![1]! });
    expect(token?.sub).toBe(player.id);

    const https = await call(loginAs.POST, {
      method: 'POST',
      body: { userId: player.id },
      user: adminId,
      headers: { 'x-forwarded-proto': 'https' },
    });
    expect(https.headers.get('set-cookie')).toMatch(/^__Secure-authjs\.session-token=.*Secure/);

    await expectError(await post(loginAs.POST, { userId: adminId }), 403, 'FORBIDDEN');
    await expectError(await post(loginAs.POST, { userId: 'ghost' }), 404, 'NOT_FOUND');
  });
});

/** Всё содержимое игровых таблиц в нормализованном виде (для сравнения двух seed). */
async function snapshot() {
  const norm = (v: unknown) => JSON.parse(JSON.stringify(v));
  return norm({
    users: await db.user.findMany({ where: { role: 'PLAYER' }, orderBy: { id: 'asc' } }),
    accounts: await db.account.findMany({ orderBy: { id: 'asc' }, omit: { id: true } }),
    tournaments: await db.tournament.findMany({ orderBy: { id: 'asc' } }),
    rounds: await db.round.findMany({ orderBy: { id: 'asc' } }),
    matches: await db.match.findMany({ orderBy: { id: 'asc' } }),
    entries: await db.entry.findMany({ orderBy: { id: 'asc' }, omit: { id: true } }),
    predictions: await db.prediction.findMany({ orderBy: { id: 'asc' }, omit: { id: true } }),
    payouts: await db.payout.findMany({ orderBy: { id: 'asc' } }),
    links: await db.trackingLink.findMany({ orderBy: { id: 'asc' } }),
    clicks: await db.trackingClick.findMany({ orderBy: { id: 'asc' }, omit: { id: true } }),
  });
}

describe.skipIf(!hasDb)('simulator: seed (BE-20)', () => {
  let adminId: string;
  beforeEach(async () => {
    await resetDb();
    useDeps();
    fakeClock.set(new Date('2030-01-01T00:00:00Z'));
    vi.stubEnv('APP_ENV', 'staging');
    adminId = (await mkAdmin()).id;
  });
  const seed = (body?: unknown) => call(seedRoute.POST, { method: 'POST', body, user: adminId });

  it('ответ: now и ids; Clock ставится на 2027-03-10T12:00:00Z', async () => {
    const res = await seed();
    expect(res.status).toBe(200);
    const b = await res.json();
    expect(b.now).toBe('2027-03-10T12:00:00.000Z');
    expect(fakeClock.now().toISOString()).toBe(b.now);
    expect(Object.keys(b.ids.users)).toEqual(['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8']);
    for (const k of ['tDraft', 'tOpen', 'tOpenBasket', 'tRunning', 'tFinished'])
      expect(b.ids.tournaments[k]).toBeTruthy();
    for (const k of ['tOpenR1', 'tBasketR1', 'tRunR1', 'tRunR2', 'tFinR1'])
      expect(b.ids.rounds[k]).toBeTruthy();
    for (const k of [
      'basket1',
      'r1m1',
      'r1m2',
      'r2m1',
      'r2m2',
      'pendingToday',
      'liveToday',
      'pendingYesterday',
      'cancelledToday',
      'fake1',
    ])
      expect(b.ids.matches[k]).toBeTruthy();
    expect(b.ids.links.seed).toBeTruthy();
    expect(b.ids.payouts.p7).toBeTruthy();
  });

  it('KPI сразу после seed — ровно как в контракте', async () => {
    await seed();
    const res = await call(dashboard.GET, { user: adminId });
    expect(await res.json()).toEqual({
      totalUsers: 1 + 8,
      activeTournaments: 3,
      todaysFixtures: 5,
      pendingResults: 3,
    });
  });

  it('детерминизм: два seed подряд (и между ними мусор) дают идентичное состояние и ids', async () => {
    const r1 = await (await seed()).json();
    const s1 = await snapshot();
    await mkUser(); // лишний игрок и турнир должны быть стёрты
    await mkGame();
    const r2 = await (await seed()).json();
    expect(r2).toEqual(r1);
    expect(await snapshot()).toEqual(s1);
    // seed с другим now сдвигает все даты относительно него и не меняет ids
    const r3 = await (await seed({ now: '2027-06-01T08:00:00.000Z' })).json();
    expect(r3.ids).toEqual(r1.ids);
    expect(fakeClock.now().toISOString()).toBe('2027-06-01T08:00:00.000Z');
    const lock = await db.round.findUniqueOrThrow({ where: { id: r3.ids.rounds.tOpenR1 } });
    expect(lock.lockAt.toISOString()).toBe('2027-06-02T08:00:00.000Z');
  });

  it('админы сохраняются, игроки пересоздаются', async () => {
    await seed();
    expect(await db.user.count({ where: { id: adminId, role: 'ADMIN' } })).toBe(1);
    expect(await db.user.count({ where: { role: 'PLAYER' } })).toBe(8);
  });

  it('содержимое набора: пользователи, победители, выплата, fake-матч', async () => {
    const { ids } = await (await seed()).json();
    const u = (k: string) => db.user.findUniqueOrThrow({ where: { id: ids.users[k] } });
    const p1 = await u('p1');
    expect(p1.displayName).toBe('SeedAlpha');
    expect(p1.trackingLinkId).toBe(ids.links.seed);
    expect((await u('p2')).displayName).toBeNull();
    const [p3, p4, p5, p6] = (await Promise.all(['p3', 'p4', 'p5', 'p6'].map(u))) as [
      User,
      User,
      User,
      User,
    ];
    expect(p3.deviceHash).toBe('seed-device-shared');
    expect(p4.deviceHash).toBe('seed-device-shared');
    expect(p5.lastIp).toBe('203.0.113.7');
    expect(p6.lastIp).toBe('203.0.113.7');
    const p7 = await u('p7');
    expect(p7.displayName).toBe('SeedWinner');
    expect(p7.walletAddress).toBeTruthy();
    const p8 = await u('p8');
    expect(p8.email).toBeNull();
    expect(p8.walletAddress).toBeNull();
    expect(
      await db.account.count({
        where: { userId: p8.id, provider: 'telegram', providerAccountId: '900000008' },
      }),
    ).toBe(1);

    const entries = await db.entry.findMany({ where: { tournamentId: ids.tournaments.tFinished } });
    expect(entries.map((e) => e.status)).toEqual(['WINNER', 'WINNER']);
    const payouts = await db.payout.findMany();
    expect(payouts).toHaveLength(1);
    expect(payouts[0]).toMatchObject({
      id: ids.payouts.p7,
      userId: p7.id,
      status: 'PENDING',
    });
    expect(payouts[0]!.amount.toFixed(2)).toBe('50.00');
    const fin = await db.tournament.findUniqueOrThrow({ where: { id: ids.tournaments.tFinished } });
    expect(fin.prizePool.toFixed(2)).toBe('100.01');
    expect(fin.prizePerWinner?.toFixed(2)).toBe('50.00');

    const running = await db.entry.findMany({ where: { tournamentId: ids.tournaments.tRunning } });
    expect(running.map((e) => e.status)).toEqual(['ALIVE', 'ALIVE']);
    const preds = await db.prediction.findMany({
      where: { entryId: { in: running.map((e) => e.id) } },
    });
    expect(preds).toHaveLength(4);
    expect(preds.every((p) => p.skillScore === null)).toBe(true);

    const fake1 = await db.match.findUniqueOrThrow({ where: { id: ids.matches.fake1 } });
    expect(fake1).toMatchObject({ provider: 'fake', externalId: 'fake-1', source: 'API' });
    // fixture заведена в fake-провайдере → sync не создаёт дубль и не меняет матч
    const sync = await call(providerSync.POST, { method: 'POST', user: adminId });
    expect(await sync.json()).toEqual({
      created: 0,
      updated: 0,
      skippedOverridden: 0,
      skippedLocked: 0,
    });
  });
});
