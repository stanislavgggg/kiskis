import { beforeEach, describe, expect, it } from 'vitest';
import {
  LIVE_EVENT_DATA_SCHEMAS,
  LIVE_LIMITS,
  adminRoundDeleteResponseSchema,
  adminTournamentProgressResponseSchema,
  roundPicksResponseSchema,
  tournamentGridResponseSchema,
  tournamentReadinessResponseSchema,
  type LiveUpdateMessage,
} from '@kiskis/shared';
import * as gridRoute from './tournaments/[id]/grid/route';
import * as picksRoute from './tournaments/[id]/rounds/[roundId]/picks/route';
import * as liveRoute from './tournaments/[id]/live/route';
import * as joinRoute from './tournaments/[id]/join/route';
import * as predictionsRoute from './rounds/[roundId]/predictions/route';
import * as readinessRoute from './admin/tournaments/[id]/readiness/route';
import * as publishRoute from './admin/tournaments/[id]/publish/route';
import * as progressRoute from './admin/tournaments/[id]/progress/route';
import * as roundRoute from './admin/rounds/[roundId]/route';
import * as banRoute from './admin/users/[id]/ban/route';
import { createInMemoryLiveBus } from '@/server/live/bus';
import { resetStreamLimits } from '@/server/live/stream';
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
  mkEntry,
  mkGame,
  mkMatch,
  mkRound,
  mkTournament,
  mkUser,
  resetDb,
  useTestDeps,
} from '@/server/testing/db';

const clock = new FakeClock(T0);
const bus = createInMemoryLiveBus();
let admin: string;

const grid = (id: string, user?: string | null) =>
  call(gridRoute.GET, { params: { id }, user: user ?? null });
const picks = (id: string, roundId: string, qs = '', user?: string) =>
  call(picksRoute.GET, {
    params: { id, roundId },
    url: `http://localhost/x${qs}`,
    user: user ?? null,
  });

describe.skipIf(!hasDb)('GGG-99: сетка, пики, мой исход', () => {
  beforeEach(async () => {
    await resetDb();
    clock.set(T0);
    bus.published.length = 0;
    useTestDeps(clock, null, { publishLive: bus.publish, liveBus: bus });
    admin = (await mkAdmin()).id;
  });

  async function running() {
    const g = await mkGame({ matches: 2, tournament: { status: 'RUNNING', name: 'Cup' } });
    const p1 = await mkUser({ displayName: 'SeedAlpha' });
    const p2 = await mkUser();
    const p3 = await mkUser();
    const e1 = await mkEntry(p1.id, g.tournament.id);
    const e2 = await mkEntry(p2.id, g.tournament.id);
    return { ...g, p1, p2, p3, e1, e2 };
  }

  it('снимок без сессии: my = null, no-store, serverNow = X-Server-Now, без PII; по slug тоже', async () => {
    const g = await running();
    const res = await grid(g.tournament.id);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const body = tournamentGridResponseSchema.parse(await res.json());
    expect(body.serverNow).toBe(res.headers.get('x-server-now'));
    expect(body.my).toBeNull();
    expect(body.tournament).toMatchObject({
      aliveCount: 2,
      totalCount: 2,
      currentRoundId: g.round.id,
    });
    expect(body.rounds[0]).toMatchObject({ phase: 'OPEN', picksOpen: true, picksRevealed: false });
    const text = JSON.stringify(body);
    expect(text).not.toMatch(/@example\.test|walletAddress|externalId|overridden/);
    const bySlug = await grid(g.tournament.slug);
    expect(bySlug.status).toBe(200);
  });

  it('DRAFT и несуществующий турнир — 404 NOT_FOUND', async () => {
    const d = await mkTournament({ status: 'DRAFT' });
    await expectError(await grid(d.id), 404, 'NOT_FOUND');
    await expectError(await grid('nope'), 404, 'NOT_FOUND');
  });

  it('с сессией: мой пик и исход; не участник — my = null; чужие пики не раскрыты до lockAt', async () => {
    const g = await running();
    const [m1, m2] = g.matches;
    await db.prediction.createMany({
      data: [
        { entryId: g.e1.id, matchId: m1!.id, pick: 'HOME', skillScore: '2-0' },
        { entryId: g.e2.id, matchId: m1!.id, pick: 'AWAY' },
      ],
    });
    const mine = tournamentGridResponseSchema.parse(
      await (await grid(g.tournament.id, g.p1.id)).json(),
    );
    expect(mine.my!.status).toBe('ALIVE');
    expect(mine.my!.rounds[0]!.matches.find((m) => m.matchId === m1!.id)).toMatchObject({
      pick: 'HOME',
      skillScore: '2-0',
      outcome: 'PENDING',
    });
    expect(mine.my!.rounds[0]!.matches.find((m) => m.matchId === m2!.id)!.outcome).toBe('OPEN');
    const r = mine.rounds[0]!.matches.find((m) => m.id === m1!.id)!;
    expect(r.picks).toEqual({ revealed: false, total: 2, HOME: null, DRAW: null, AWAY: null });
    const stranger = tournamentGridResponseSchema.parse(
      await (await grid(g.tournament.id, g.p3.id)).json(),
    );
    expect(stranger.my).toBeNull();
  });

  it('пики: до lockAt пусто (200); после lockAt раскрыто сразу, без закрытия воркером; пагинация; чужой раунд 404', async () => {
    const g = await running();
    const m1 = g.matches[0]!;
    await db.prediction.createMany({
      data: [
        { entryId: g.e1.id, matchId: m1.id, pick: 'HOME' },
        { entryId: g.e2.id, matchId: m1.id, pick: 'AWAY' },
      ],
    });
    clock.set(at(2 * H - 1000));
    const hidden = roundPicksResponseSchema.parse(
      await (await picks(g.tournament.id, g.round.id)).json(),
    );
    expect(hidden).toMatchObject({
      revealed: false,
      items: [],
      nextCursor: null,
      revealAt: g.round.lockAt.toISOString(),
    });

    clock.set(at(2 * H + 1000)); // round.status всё ещё PENDING
    const shown = roundPicksResponseSchema.parse(
      await (await picks(g.tournament.id, g.round.id, '', g.p1.id)).json(),
    );
    expect(shown.revealed).toBe(true);
    expect(shown.items.map((i) => i.publicName)).toEqual([
      'SeedAlpha',
      `Player-${g.p2.id.slice(0, 6)}`,
    ]);
    expect(shown.items.map((i) => i.isMe)).toEqual([true, false]);
    expect(shown.items[1]!.picks.find((x) => x.matchId === m1.id)!.pick).toBe('AWAY');
    expect(shown.items[0]!.picks).toHaveLength(2);
    expect(JSON.stringify(shown)).not.toMatch(/userId|entryId|@example/);
    const g2 = tournamentGridResponseSchema.parse(await (await grid(g.tournament.id)).json());
    expect(g2.rounds[0]!.matches.find((m) => m.id === m1.id)!.picks).toEqual({
      revealed: true,
      total: 2,
      HOME: 1,
      DRAW: 0,
      AWAY: 1,
    });

    const p1 = roundPicksResponseSchema.parse(
      await (await picks(g.tournament.id, g.round.id, '?limit=1')).json(),
    );
    expect(p1.items).toHaveLength(1);
    expect(p1.nextCursor).not.toBeNull();
    const p2 = roundPicksResponseSchema.parse(
      await (await picks(g.tournament.id, g.round.id, `?limit=1&cursor=${p1.nextCursor}`)).json(),
    );
    expect(p2.items).toHaveLength(1);
    expect(p2.items[0]!.publicName).not.toBe(p1.items[0]!.publicName);
    expect(p2.nextCursor).toBeNull();
    await expectError(
      await picks(g.tournament.id, g.round.id, '?cursor=garbage'),
      400,
      'VALIDATION_ERROR',
    );

    const other = await mkGame({ tournament: { status: 'RUNNING' } });
    await expectError(await picks(g.tournament.id, other.round.id), 404, 'NOT_FOUND');
  });

  it('перенос раунда в будущее снова скрывает пики; пауза после lockAt — тоже', async () => {
    const g = await running();
    clock.set(at(2 * H + 1000));
    expect(
      ((await (await picks(g.tournament.id, g.round.id)).json()) as { revealed: boolean }).revealed,
    ).toBe(true);
    await db.round.update({ where: { id: g.round.id }, data: { needsAdminDecision: true } });
    expect(
      ((await (await picks(g.tournament.id, g.round.id)).json()) as { revealed: boolean }).revealed,
    ).toBe(false);
    await db.round.update({
      where: { id: g.round.id },
      data: { needsAdminDecision: false, lockAt: at(5 * H) },
    });
    const again = roundPicksResponseSchema.parse(
      await (await picks(g.tournament.id, g.round.id)).json(),
    );
    expect(again).toMatchObject({ revealed: false, items: [] });
  });

  it('FINISHED: нерассчитанный раунд — CLOSED, приём закрыт, пики раскрыты; победители — publicName', async () => {
    const g = await running();
    await db.entry.update({ where: { id: g.e1.id }, data: { status: 'WINNER' } });
    await db.entry.update({
      where: { id: g.e2.id },
      data: { status: 'ELIMINATED', eliminationReason: 'ROUND', eliminatedInRound: 1 },
    });
    await db.tournament.update({ where: { id: g.tournament.id }, data: { status: 'FINISHED' } });
    const body = tournamentGridResponseSchema.parse(
      await (await grid(g.tournament.id, g.p1.id)).json(),
    );
    expect(body.rounds[0]).toMatchObject({
      phase: 'CLOSED',
      picksOpen: false,
      picksRevealed: true,
    });
    expect(body.tournament.winners).toEqual([{ publicName: 'SeedAlpha' }]);
    expect(body.tournament.aliveCount).toBe(0);
  });

  it('рассчитанный раунд: прошли/выбыли/исключены; ничья и отмена в исходах', async () => {
    const g = await mkGame({
      matches: 2,
      tournament: { status: 'RUNNING' },
      round: { status: 'SETTLED', lockAt: at(-5 * H) },
    });
    const [m1, m2] = g.matches;
    await db.match.update({
      where: { id: m1!.id },
      data: {
        status: 'FINISHED',
        winner: 'DRAW',
        homeScore: 1,
        awayScore: 1,
        startsAt: at(-4 * H),
      },
    });
    await db.match.update({
      where: { id: m2!.id },
      data: { status: 'CANCELLED', startsAt: at(-3 * H) },
    });
    const a = await mkUser();
    const b = await mkUser();
    const c = await mkUser({ isBanned: true });
    const ea = await mkEntry(a.id, g.tournament.id, 'ALIVE');
    await mkEntry(b.id, g.tournament.id, 'ELIMINATED', {
      eliminatedInRound: 1,
      eliminationReason: 'ROUND',
    });
    await mkEntry(c.id, g.tournament.id, 'ELIMINATED', {
      eliminatedInRound: 1,
      eliminationReason: 'BAN',
    });
    await db.prediction.create({ data: { entryId: ea.id, matchId: m1!.id, pick: 'DRAW' } });
    const body = tournamentGridResponseSchema.parse(
      await (await grid(g.tournament.id, b.id)).json(),
    );
    expect(body.rounds[0]).toMatchObject({
      phase: 'SETTLED',
      survivedCount: 1,
      eliminatedCount: 1,
      bannedCount: 1,
    });
    expect(body.my!.rounds[0]!.result).toBe('ELIMINATED');
    expect(body.my!.rounds[0]!.matches.map((m) => m.outcome)).toEqual(['MISSED', 'VOID']);
    const mine = tournamentGridResponseSchema.parse(
      await (await grid(g.tournament.id, a.id)).json(),
    );
    expect(mine.my!.rounds[0]!.matches.map((m) => m.outcome)).toEqual(['CORRECT', 'VOID']);
  });
});

describe.skipIf(!hasDb)('GGG-99: live-публикация после коммита', () => {
  beforeEach(async () => {
    await resetDb();
    clock.set(T0);
    bus.published.length = 0;
    useTestDeps(clock, null, { publishLive: bus.publish, liveBus: bus });
    admin = (await mkAdmin()).id;
  });
  const kinds = () => bus.published.map((m: LiveUpdateMessage) => `${m.tournamentId}|${m.kind}`);

  it('прогноз → match (picks.total); идентичный повтор и ошибка — без сигнала', async () => {
    const g = await mkGame({ tournament: { status: 'RUNNING' } });
    const p = await mkUser();
    await mkEntry(p.id, g.tournament.id);
    const put = (pick: string) =>
      call(predictionsRoute.PUT, {
        method: 'PUT',
        user: p.id,
        params: { roundId: g.round.id },
        body: { predictions: [{ matchId: g.matches[0]!.id, pick }] },
      });
    expect((await put('HOME')).status).toBe(200);
    expect(bus.published).toEqual([
      { tournamentId: g.tournament.id, kind: 'match', matchIds: [g.matches[0]!.id] },
    ]);
    bus.published.length = 0;
    expect((await put('HOME')).status).toBe(200); // идентичный повтор
    expect(bus.published).toHaveLength(0);
    expect((await put('DRAW')).status).toBe(200);
    expect(bus.published).toHaveLength(1);
    bus.published.length = 0;
    clock.set(at(3 * H));
    await expectError(await put('AWAY'), 422, 'ROUND_LOCKED');
    expect(bus.published).toHaveLength(0);
  });

  it('вступление → entries; бан → round; публикация → tournament', async () => {
    const t = await mkTournament({ status: 'OPEN' });
    await mkRound(t.id, { index: 1 });
    const u = await mkUser();
    expect(
      (await call(joinRoute.POST, { method: 'POST', user: u.id, params: { id: t.id } })).status,
    ).toBe(200);
    expect(kinds()).toEqual([`${t.id}|entries`]);
    bus.published.length = 0;
    expect(
      (await call(banRoute.POST, { method: 'POST', user: admin, params: { id: u.id } })).status,
    ).toBe(200);
    expect(kinds()).toEqual([`${t.id}|round`]);
    bus.published.length = 0;
    // повторный бан — без изменений и без сигнала
    expect(
      (await call(banRoute.POST, { method: 'POST', user: admin, params: { id: u.id } })).status,
    ).toBe(200);
    expect(bus.published).toHaveLength(0);
  });

  it('сбой публикации не ломает мутацию (2xx)', async () => {
    useTestDeps(clock, null, {
      publishLive: async () => {
        throw new Error('redis down');
      },
      liveBus: bus,
    });
    const t = await mkTournament({ status: 'OPEN' });
    await mkRound(t.id, { index: 1 });
    const u = await mkUser();
    expect(
      (await call(joinRoute.POST, { method: 'POST', user: u.id, params: { id: t.id } })).status,
    ).toBe(200);
    expect(await db.entry.count({ where: { tournamentId: t.id } })).toBe(1);
  });
});

describe.skipIf(!hasDb)('GGG-99: поток SSE (route)', () => {
  beforeEach(async () => {
    await resetDb();
    clock.set(T0);
    resetStreamLimits();
    useTestDeps(clock, null, { publishLive: bus.publish, liveBus: bus });
  });

  it('заголовки, retry, первый snapshot = grid; 404 для DRAFT; 6-й поток с одного IP — 429', async () => {
    const g = await mkGame({ tournament: { status: 'RUNNING' } });
    const open = () =>
      call(liveRoute.GET, {
        params: { id: g.tournament.id },
        headers: { 'x-forwarded-for': '9.9.9.9' },
      });
    const res = await open();
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('x-accel-buffering')).toBe('no');
    const reader = res.body!.getReader();
    const dec = new TextDecoder();
    let text = '';
    while (!text.includes('event: snapshot\n') || !text.endsWith('\n\n')) {
      const { value, done } = await reader.read();
      if (done) break;
      text += dec.decode(value);
    }
    expect(text.startsWith('retry: 3000\n\n')).toBe(true);
    const data = JSON.parse(text.split('event: snapshot\ndata: ')[1]!.split('\n')[0]!);
    expect(() => LIVE_EVENT_DATA_SCHEMAS.snapshot.parse(data)).not.toThrow();
    const direct = await (await call(gridRoute.GET, { params: { id: g.tournament.id } })).json();
    expect(data).toEqual(direct);

    const opened = [res];
    for (let i = 1; i < LIVE_LIMITS.maxStreamsPerIp; i++) opened.push(await open());
    await expectError(await open(), 429, 'TOO_MANY_STREAMS');
    await reader.cancel();
    for (const r of opened.slice(1)) await r.body!.cancel();
    const again = await open(); // слот освобождён
    expect(again.status).toBe(200);
    await again.body!.cancel();

    const d = await mkTournament({ status: 'DRAFT' });
    await expectError(await call(liveRoute.GET, { params: { id: d.id } }), 404, 'NOT_FOUND');
  });
});

describe.skipIf(!hasDb)(
  'GGG-99: мастер турнира — readiness / publish / delete round / progress',
  () => {
    beforeEach(async () => {
      await resetDb();
      clock.set(T0);
      bus.published.length = 0;
      useTestDeps(clock, null, { publishLive: bus.publish, liveBus: bus });
      admin = (await mkAdmin()).id;
    });
    const readiness = (id: string, user: string | null = admin) =>
      call(readinessRoute.GET, { user, params: { id } });
    const publish = (id: string, user: string | null = admin, body?: unknown) =>
      call(publishRoute.POST, { method: 'POST', user, params: { id }, body });

    it('нет раундов: NO_ROUNDS; publish — 409 TOURNAMENT_NOT_READY с details.blockers, статус DRAFT; не-админ 403', async () => {
      const t = await mkTournament({ status: 'DRAFT' });
      const r = tournamentReadinessResponseSchema.parse(await (await readiness(t.id)).json());
      expect(r).toMatchObject({
        ready: false,
        status: 'DRAFT',
        blockers: [{ code: 'NO_ROUNDS', roundId: null, matchId: null }],
      });
      const res = await publish(t.id);
      expect(res.status).toBe(409);
      const body = (await res.json()) as {
        error: { code: string; details: { blockers: unknown[] } };
      };
      expect(body.error.code).toBe('TOURNAMENT_NOT_READY');
      expect(body.error.details.blockers).toEqual(r.blockers);
      expect((await db.tournament.findUniqueOrThrow({ where: { id: t.id } })).status).toBe('DRAFT');
      expect(await auditRows({ action: 'TOURNAMENT_STATUS' })).toHaveLength(0);
      const player = await mkUser();
      await expectError(await readiness(t.id, player.id), 403, 'FORBIDDEN');
      await expectError(await publish(t.id, player.id), 403, 'FORBIDDEN');
      await expectError(await readiness('nope'), 404, 'NOT_FOUND');
    });

    it('предупреждения не блокируют: publish → OPEN, warnings, аудит via=publish, сигнал tournament; повтор — 409', async () => {
      const t = await mkTournament({ status: 'DRAFT', prizePool: '0.00' });
      const r1 = await mkRound(t.id, { index: 1, lockAt: at(10 * H) });
      const r2 = await mkRound(t.id, { index: 2, lockAt: at(5 * H) });
      await mkMatch({ roundId: r1.id, startsAt: at(11 * H) });
      await mkMatch({ roundId: r2.id, startsAt: at(6 * H) });
      const ready = tournamentReadinessResponseSchema.parse(await (await readiness(t.id)).json());
      expect(ready.ready).toBe(true);
      expect(ready.warnings.map((w) => w.code)).toEqual(['PRIZE_POOL_ZERO', 'ROUND_ORDER']);
      const res = await publish(t.id, admin, {});
      expect(res.status).toBe(200);
      const body = (await res.json()) as { status: string; warnings: unknown[] };
      expect(body.status).toBe('OPEN');
      expect(body.warnings).toHaveLength(2);
      const audit = await auditRows({ action: 'TOURNAMENT_STATUS' });
      expect(audit).toHaveLength(1);
      expect(audit[0]!.meta).toMatchObject({ from: 'DRAFT', to: 'OPEN', via: 'publish' });
      expect(bus.published).toEqual([{ tournamentId: t.id, kind: 'tournament' }]);
      await expectError(await publish(t.id), 409, 'INVALID_STATUS_TRANSITION');
      // для не-DRAFT readiness: ready = false
      expect(((await (await readiness(t.id)).json()) as { ready: boolean }).ready).toBe(false);
      await expectError(await publish(t.id, admin, { x: 1 }), 400, 'VALIDATION_ERROR');
    });

    it('блокеры: смена sport, часы позже lockAt, раунд на паузе', async () => {
      const t = await mkTournament({ status: 'DRAFT', sport: 'FOOTBALL' });
      const r = await mkRound(t.id, { index: 1, lockAt: at(2 * H) });
      const m = await mkMatch({ roundId: r.id, startsAt: at(3 * H), sport: 'BASKETBALL' });
      let codes = tournamentReadinessResponseSchema.parse(
        await (await readiness(t.id)).json(),
      ).blockers;
      expect(codes).toEqual([{ code: 'ROUND_SPORT_MISMATCH', roundId: r.id, matchId: m.id }]);
      await db.match.update({ where: { id: m.id }, data: { sport: 'FOOTBALL' } });
      clock.set(at(4 * H));
      codes = tournamentReadinessResponseSchema.parse(
        await (await readiness(t.id)).json(),
      ).blockers;
      expect(codes.map((c) => c.code)).toEqual([
        'ROUND_LOCK_IN_PAST',
        'ROUND_MATCH_NOT_PREDICTABLE',
      ]);
      clock.set(T0);
      await db.round.update({ where: { id: r.id }, data: { needsAdminDecision: true } });
      codes = tournamentReadinessResponseSchema.parse(
        await (await readiness(t.id)).json(),
      ).blockers;
      expect(codes.map((c) => c.code)).toEqual(['ROUND_ON_HOLD']);
      expect((await publish(t.id)).status).toBe(409);
    });

    it('DELETE раунда DRAFT: матчи свободны, index без пропусков (сдвиг по одному), аудит; не-DRAFT — 409; нет — 404', async () => {
      const t = await mkTournament({ status: 'DRAFT' });
      const r1 = await mkRound(t.id, { index: 1, lockAt: at(2 * H) });
      const r2 = await mkRound(t.id, { index: 2, lockAt: at(3 * H) });
      const r3 = await mkRound(t.id, { index: 3, lockAt: at(4 * H) });
      const m1 = await mkMatch({ roundId: r1.id, startsAt: at(5 * H) });
      const del = (id: string) =>
        call(roundRoute.DELETE, { method: 'DELETE', user: admin, params: { roundId: id } });
      const res = await del(r1.id);
      expect(res.status).toBe(200);
      const body = adminRoundDeleteResponseSchema.parse(await res.json());
      expect(body.rounds.map((r) => [r.id, r.index])).toEqual([
        [r2.id, 1],
        [r3.id, 2],
      ]);
      expect((await db.match.findUniqueOrThrow({ where: { id: m1.id } })).roundId).toBeNull();
      const audit = await auditRows({ action: 'ROUND_DELETE' });
      expect(audit).toHaveLength(1);
      expect(audit[0]!.meta).toMatchObject({
        index: 1,
        matchIds: [m1.id],
        reindexed: [
          { roundId: r2.id, from: 2, to: 1 },
          { roundId: r3.id, from: 3, to: 2 },
        ],
      });
      await expectError(await del('nope'), 404, 'NOT_FOUND');
      const open = await mkGame({ tournament: { status: 'OPEN' } });
      await expectError(await del(open.round.id), 409, 'ROUND_NOT_EDITABLE');
      const player = await mkUser();
      await expectError(
        await call(roundRoute.DELETE, {
          method: 'DELETE',
          user: player.id,
          params: { roundId: r2.id },
        }),
        403,
        'FORBIDDEN',
      );
    });

    it('progress: счётчики, блокеры по шагам времени; DRAFT и FINISHED — без блокеров; settlement; не-админ 403; только чтение', async () => {
      const g = await mkGame({
        matches: 2,
        tournament: { status: 'RUNNING', prizePerWinner: null },
      });
      const p1 = await mkUser();
      const p2 = await mkUser();
      const e1 = await mkEntry(p1.id, g.tournament.id);
      await mkEntry(p2.id, g.tournament.id);
      await db.prediction.create({
        data: { entryId: e1.id, matchId: g.matches[0]!.id, pick: 'HOME' },
      });
      const progress = async (id = g.tournament.id, user: string | null = admin) =>
        adminTournamentProgressResponseSchema.parse(
          await (await call(progressRoute.GET, { user, params: { id } })).json(),
        );

      let p = await progress();
      expect(p.tournament).toMatchObject({
        aliveCount: 2,
        totalCount: 2,
        currentRoundId: g.round.id,
        canFinish: true,
      });
      expect(p.rounds[0]).toMatchObject({ phase: 'OPEN', blockers: [] });
      expect(p.rounds[0]!.counts).toMatchObject({ inPlay: 2, picksComplete: 0, picksMissing: 2 });
      expect(p.rounds[0]!.matches[0]!.predictions).toEqual({ total: 1, HOME: 1, DRAW: 0, AWAY: 0 });

      await db.round.update({ where: { id: g.round.id }, data: { status: 'LOCKED' } });
      clock.set(at(2 * H + 60_000));
      p = await progress();
      expect(p.rounds[0]!.phase).toBe('CLOSED');
      expect(p.rounds[0]!.blockers.map((b) => b.code)).toEqual([
        'MATCH_NOT_STARTED',
        'MATCH_NOT_STARTED',
      ]);
      expect(p.tournament.canFinish).toBe(false);
      clock.set(at(3 * H + 60_000));
      expect((await progress()).rounds[0]!.blockers.map((b) => b.code)).toEqual([
        'MATCH_IN_PROGRESS',
        'MATCH_IN_PROGRESS',
      ]);
      clock.set(at(6 * H + 60_000));
      expect((await progress()).rounds[0]!.blockers.map((b) => b.code)).toEqual([
        'MATCH_RESULT_OVERDUE',
        'MATCH_RESULT_OVERDUE',
      ]);
      await db.match.update({
        where: { id: g.matches[0]!.id },
        data: { providerStatus: 'POSTPONED' },
      });
      expect((await progress()).rounds[0]!.blockers[0]).toEqual({
        code: 'MATCH_PROVIDER_POSTPONED',
        matchId: g.matches[0]!.id,
      });
      await db.match.updateMany({
        where: { roundId: g.round.id },
        data: { status: 'FINISHED', winner: 'HOME', providerStatus: null },
      });
      expect((await progress()).rounds[0]!.blockers).toEqual([
        { code: 'SETTLE_PENDING', matchId: null },
      ]);

      // все отменены → пауза
      await db.match.updateMany({
        where: { roundId: g.round.id },
        data: { status: 'CANCELLED', winner: null },
      });
      await db.round.update({ where: { id: g.round.id }, data: { needsAdminDecision: true } });
      p = await progress();
      expect(p.rounds[0]).toMatchObject({ phase: 'ON_HOLD', holdReason: 'ALL_CANCELLED' });
      expect(p.rounds[0]!.blockers).toEqual([{ code: 'ON_HOLD_ALL_CANCELLED', matchId: null }]);

      // DRAFT / FINISHED — нет ложного LOCK_PENDING
      const draft = await mkTournament({ status: 'DRAFT' });
      await mkRound(draft.id, { index: 1, lockAt: at(-H) });
      expect((await progress(draft.id)).rounds[0]!.blockers).toEqual([]);
      const fin = await mkGame({
        tournament: { status: 'FINISHED', prizePerWinner: '50.00' },
        round: { lockAt: at(100 * H) },
      });
      const w1 = await mkUser({ displayName: 'SeedGamma', walletAddress: '0x' + 'a'.repeat(40) });
      const w2 = await mkUser();
      await mkEntry(w1.id, fin.tournament.id, 'WINNER');
      await mkEntry(w2.id, fin.tournament.id, 'WINNER');
      await db.payout.create({
        data: {
          userId: w1.id,
          tournamentId: fin.tournament.id,
          walletAddress: '0x' + 'a'.repeat(40),
          amount: '50.00',
        },
      });
      const f = await progress(fin.tournament.id);
      expect(f.rounds[0]).toMatchObject({ phase: 'CLOSED', blockers: [] });
      expect(f.settlement).toMatchObject({
        prizePerWinner: '50.00',
        asset: 'USDT',
        payoutsPending: 1,
        payoutsPaid: 0,
        winnersWithoutWallet: 1,
      });
      expect(f.settlement!.winners).toEqual(
        [
          { publicName: 'Player-' + w2.id.slice(0, 6), walletSet: false, payoutStatus: null },
          { publicName: 'SeedGamma', walletSet: true, payoutStatus: 'PENDING' },
        ].sort((a, b) => (a.publicName < b.publicName ? -1 : 1)),
      );
      expect(await auditRows()).toHaveLength(0);
      const player = await mkUser();
      await expectError(
        await call(progressRoute.GET, { user: player.id, params: { id: g.tournament.id } }),
        403,
        'FORBIDDEN',
      );
      await expectError(
        await call(progressRoute.GET, { user: null, params: { id: g.tournament.id } }),
        401,
        'UNAUTHENTICATED',
      );
      await expectError(
        await call(progressRoute.GET, { user: admin, params: { id: 'nope' } }),
        404,
        'NOT_FOUND',
      );
    });
  },
);
