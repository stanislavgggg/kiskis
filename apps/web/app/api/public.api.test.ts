import { beforeEach, describe, expect, it } from 'vitest';
import {
  publicLeaderboardTopResponseSchema,
  publicNextDeadlineResponseSchema,
  publicResultsResponseSchema,
  publicRunningTournamentsResponseSchema,
  publicStatsResponseSchema,
  publicUpcomingResponseSchema,
} from '@kiskis/shared';
import { GET as upcoming } from '@/app/api/public/matches/upcoming/route';
import { GET as results } from '@/app/api/public/matches/results/route';
import { GET as nextDeadline } from '@/app/api/public/next-deadline/route';
import { GET as running } from '@/app/api/public/tournaments/running/route';
import { GET as stats } from '@/app/api/public/stats/route';
import { GET as top } from '@/app/api/public/leaderboard/top/route';
import { clearPublicCache } from '@/server/public-cache';
import {
  FakeClock,
  H,
  T0,
  at,
  call,
  db,
  expectError,
  hasDb,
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
const get = (h: Parameters<typeof call>[0], path: string, user: string | null = null) =>
  call(h, { user, url: `http://x/api/public/${path}` });

describe.skipIf(!hasDb)('GET /api/public/* (§4.1)', () => {
  beforeEach(async () => {
    await resetDb();
    await db.competition.deleteMany();
    clearPublicCache();
    clock.set(T0);
    useTestDeps(clock);
  });

  it('без сессии: 200, no-store, X-Server-Now; забаненный получает то же', async () => {
    const banned = await mkUser({ isBanned: true });
    for (const [h, p] of [
      [upcoming, 'matches/upcoming'],
      [results, 'matches/results'],
      [nextDeadline, 'next-deadline'],
      [stats, 'stats'],
      [top, 'leaderboard/top'],
      [running, 'tournaments/running'],
    ] as const) {
      for (const user of [null, banned.id]) {
        const res = await get(h, p, user);
        expect(res.status).toBe(200);
        expect(res.headers.get('cache-control')).toBe('no-store');
        expect(res.headers.get('x-server-now')).toBe(T0.toISOString());
      }
    }
  });

  it('валидация query: неизвестный параметр и limit вне диапазона — 400', async () => {
    await expectError(await get(upcoming, 'matches/upcoming?limit=0'), 400, 'VALIDATION_ERROR');
    await expectError(await get(upcoming, 'matches/upcoming?limit=31'), 400, 'VALIDATION_ERROR');
    await expectError(await get(results, 'matches/results?limit=25'), 400, 'VALIDATION_ERROR');
    await expectError(await get(results, 'matches/results?x=1'), 400, 'VALIDATION_ERROR');
    await expectError(await get(stats, 'stats?x=1'), 400, 'VALIDATION_ERROR');
  });

  it('пустая БД: пустые списки и null', async () => {
    expect(await (await get(upcoming, 'matches/upcoming')).json()).toEqual({ items: [] });
    expect(await (await get(results, 'matches/results')).json()).toEqual({ items: [] });
    expect(await (await get(nextDeadline, 'next-deadline')).json()).toEqual({ item: null });
    expect(await (await get(top, 'leaderboard/top')).json()).toEqual({
      tournament: null,
      items: [],
    });
    const s = publicStatsResponseSchema.parse(await (await get(stats, 'stats')).json());
    expect(s).toMatchObject({
      players: 0,
      alivePlayers: 0,
      activeTournaments: 0,
      prizePool: '0.00',
      prizesPaid: '0.00',
      featuredTournamentId: null,
    });
  });

  it('upcoming: LIVE первыми, SCHEDULED с startsAt >= now, без DRAFT/без раунда/CANCELLED', async () => {
    const t = await mkTournament({ status: 'RUNNING' });
    const draft = await mkTournament({ status: 'DRAFT' });
    const r = await mkRound(t.id);
    const rd = await mkRound(draft.id);
    const comp = await db.competition.create({
      data: { provider: 'fake', externalId: 'c1', sport: 'FOOTBALL', type: 'CUP', name: 'Cup' },
    });
    const later = await mkMatch({ roundId: r.id, startsAt: at(5 * H), competitionId: comp.id });
    const soon = await mkMatch({ roundId: r.id, startsAt: at(3 * H) });
    const live = await mkMatch({
      roundId: r.id,
      startsAt: at(-H),
      status: 'LIVE',
      homeScore: 1,
      awayScore: 0,
    });
    await mkMatch({ roundId: r.id, startsAt: at(-H) }); // начался, синк не дал LIVE
    await mkMatch({ roundId: r.id, startsAt: at(4 * H), status: 'CANCELLED' });
    await mkMatch({ startsAt: at(4 * H) }); // без раунда
    await mkMatch({ roundId: rd.id, startsAt: at(4 * H) }); // DRAFT

    const body = publicUpcomingResponseSchema.parse(
      await (await get(upcoming, 'matches/upcoming')).json(),
    );
    expect(body.items.map((m) => m.id)).toEqual([live.id, soon.id, later.id]);
    expect(body.items[0]).toMatchObject({ status: 'LIVE', homeScore: 1, awayScore: 0 });
    expect(body.items[1]).toMatchObject({ homeScore: null, winner: null, competition: null });
    expect(body.items[2]).toMatchObject({
      league: 'Cup',
      competition: { id: comp.id, type: 'CUP' },
    });

    const lim = await (await get(upcoming, 'matches/upcoming?limit=1')).json();
    expect(lim.items.map((m: { id: string }) => m.id)).toEqual([live.id]);
  });

  it('results: playersCount, eliminatedCount (null до расчёта; без BAN; override учтён)', async () => {
    const t = await mkTournament({ status: 'RUNNING' });
    const r1 = await mkRound(t.id, { index: 1, status: 'SETTLED' });
    const r2 = await mkRound(t.id, { index: 2, status: 'LOCKED' });
    const m1 = await mkMatch({
      roundId: r1.id,
      status: 'FINISHED',
      winner: 'HOME',
      homeScore: 1,
      awayScore: 0,
      startsAt: at(-18 * H),
    });
    const m2 = await mkMatch({
      roundId: r2.id,
      status: 'FINISHED',
      winner: 'AWAY',
      startsAt: at(-2 * H),
    });
    const [u1, u2, u3, u4] = await Promise.all([mkUser(), mkUser(), mkUser(), mkUser()]);
    const ok = await mkEntry(u1.id, t.id, 'ALIVE');
    const wrong = await mkEntry(u2.id, t.id, 'ELIMINATED', {
      eliminationReason: 'ROUND',
      eliminatedInRound: 1,
    });
    const none = await mkEntry(u3.id, t.id, 'ELIMINATED', {
      eliminationReason: 'ROUND',
      eliminatedInRound: 1,
    });
    const banned = await mkEntry(u4.id, t.id, 'ELIMINATED', {
      eliminationReason: 'BAN',
      eliminatedInRound: 1,
    });
    await db.prediction.createMany({
      data: [
        { entryId: ok.id, matchId: m1.id, pick: 'HOME' },
        { entryId: wrong.id, matchId: m1.id, pick: 'AWAY' },
        { entryId: banned.id, matchId: m1.id, pick: 'AWAY' },
        { entryId: ok.id, matchId: m2.id, pick: 'AWAY' },
      ],
    });
    void none;

    const body = publicResultsResponseSchema.parse(
      await (await get(results, 'matches/results')).json(),
    );
    expect(body.items.map((m) => m.id)).toEqual([m2.id, m1.id]);
    expect(body.items[0]).toMatchObject({ playersCount: 1, eliminatedCount: null });
    expect(body.items[1]).toMatchObject({ playersCount: 3, eliminatedCount: 2 });
  });

  it('next-deadline: ближайший PENDING-раунд, matches без CANCELLED, aliveCount', async () => {
    const far = await mkGame({ round: { lockAt: at(10 * H) }, tournament: { status: 'OPEN' } });
    const near = await mkGame({
      matches: 0,
      tournament: { status: 'RUNNING', prizePool: '50.00' },
    });
    const a = await mkMatch({ roundId: near.round.id, startsAt: at(4 * H) });
    const b = await mkMatch({ roundId: near.round.id, startsAt: at(3 * H) });
    await mkMatch({ roundId: near.round.id, status: 'CANCELLED' });
    const u = await mkUser();
    await mkEntry(u.id, near.tournament.id, 'ALIVE');
    await mkRound(far.tournament.id, { index: 2, lockAt: at(-H) }); // lockAt в прошлом — не берётся

    const body = publicNextDeadlineResponseSchema.parse(
      await (await get(nextDeadline, 'next-deadline')).json(),
    );
    expect(body.item?.tournament).toMatchObject({
      id: near.tournament.id,
      prizePool: '50.00',
      aliveCount: 1,
      totalCount: 1,
    });
    expect(body.item?.matches.map((m) => m.id)).toEqual([b.id, a.id]);
  });

  it('next-deadline: закрытый раунд не отдаётся из кеша', async () => {
    const g = await mkGame({ tournament: { status: 'RUNNING' } });
    const first = await (await get(nextDeadline, 'next-deadline')).json();
    expect(first.item.round.id).toBe(g.round.id);
    clock.set(at(2 * H + 1000)); // lockAt = T0+2h прошёл, TTL (15 с) ещё не вышел по Clock? сдвиг > TTL, но проверяем и lockAt
    const second = await (await get(nextDeadline, 'next-deadline')).json();
    expect(second).toEqual({ item: null });
  });

  it('stats и витринный турнир: считает по правилам, без забаненных и DRAFT', async () => {
    const run = await mkGame({ tournament: { status: 'RUNNING', prizePool: '50.00' } });
    const open = await mkTournament({ status: 'OPEN', prizePool: '100.00' });
    await mkTournament({ status: 'DRAFT', prizePool: '999.00' });
    const [p1, p2] = await Promise.all([mkUser(), mkUser()]);
    await mkUser({ isBanned: true });
    await mkUser({ role: 'ADMIN' });
    await mkEntry(p1.id, run.tournament.id, 'ALIVE');
    await mkEntry(p2.id, open.id, 'ALIVE');
    await db.payout.create({
      data: {
        userId: p1.id,
        tournamentId: run.tournament.id,
        walletAddress: 'w',
        amount: '12.50',
        status: 'PAID',
      },
    });
    const s = publicStatsResponseSchema.parse(await (await get(stats, 'stats')).json());
    expect(s).toEqual({
      players: 2,
      alivePlayers: 2,
      activeTournaments: 2,
      prizePool: '150.00',
      prizesPaid: '12.50',
      asset: 'USDT',
      featuredTournamentId: run.tournament.id,
    });
  });

  it('leaderboard/top: до 3 строк, без userId/email', async () => {
    const g = await mkGame({ tournament: { status: 'RUNNING' } });
    for (let i = 0; i < 4; i++) await mkEntry((await mkUser()).id, g.tournament.id, 'ALIVE');
    const raw = await (await get(top, 'leaderboard/top')).json();
    const body = publicLeaderboardTopResponseSchema.parse(raw);
    expect(body.tournament).toMatchObject({ id: g.tournament.id, aliveCount: 4, totalCount: 4 });
    expect(body.items).toHaveLength(3);
    expect(JSON.stringify(raw)).not.toMatch(/userId|email/);
  });

  it('витрина: нет активных → последний FINISHED', async () => {
    const f1 = await mkTournament({ status: 'FINISHED', endAt: at(-10 * H) });
    const f2 = await mkTournament({ status: 'FINISHED', endAt: at(-H) });
    void f1;
    const s = await (await get(stats, 'stats')).json();
    expect(s.featuredTournamentId).toBe(f2.id);
  });

  it('tournaments/running: только RUNNING, порядок, nextLockAt, счётчики, без лишних полей', async () => {
    const soon = await mkGame({
      round: { lockAt: at(2 * H) },
      tournament: { status: 'RUNNING', prizePool: '50.00' },
    });
    const later = await mkGame({ round: { lockAt: at(5 * H) }, tournament: { status: 'RUNNING' } });
    const noLock = await mkTournament({ status: 'RUNNING' });
    await mkRound(noLock.id, { index: 1, lockAt: at(-H) }); // закрыт — nextLockAt null
    await mkGame({ tournament: { status: 'OPEN' } });
    await mkGame({ tournament: { status: 'DRAFT' } });
    await mkGame({ tournament: { status: 'FINISHED' } });
    const u1 = await mkUser();
    const u2 = await mkUser();
    await mkEntry(u1.id, soon.tournament.id, 'ALIVE');
    await mkEntry(u2.id, soon.tournament.id, 'ELIMINATED');

    const body = publicRunningTournamentsResponseSchema.parse(
      await (await get(running, 'tournaments/running')).json(),
    );
    expect(body.items.map((i) => i.id)).toEqual([
      soon.tournament.id,
      later.tournament.id,
      noLock.id,
    ]);
    expect(body.items[0]).toMatchObject({
      status: 'RUNNING',
      prizePool: '50.00',
      asset: 'USDT',
      aliveCount: 1,
      totalCount: 2,
      nextLockAt: at(2 * H).toISOString(),
    });
    expect(body.items[2]!.nextLockAt).toBeNull();

    const lim = await (await get(running, 'tournaments/running?limit=1')).json();
    expect(lim.items).toHaveLength(1);
    expectError(await get(running, 'tournaments/running?limit=13'), 400, 'VALIDATION_ERROR');
    expectError(await get(running, 'tournaments/running?x=1'), 400, 'VALIDATION_ERROR');
  });

  it('tournaments/running: пусто — 200 { items: [] }; закрытый раунд не отдаётся из кеша', async () => {
    expect(await (await get(running, 'tournaments/running')).json()).toEqual({ items: [] });
    const g = await mkGame({ tournament: { status: 'RUNNING' } });
    clearPublicCache();
    const first = await (await get(running, 'tournaments/running')).json();
    expect(first.items[0].id).toBe(g.tournament.id);
    expect(first.items[0].nextLockAt).not.toBeNull();
    clock.set(at(2 * H + 1000));
    const second = await (await get(running, 'tournaments/running')).json();
    expect(second.items[0].nextLockAt).toBeNull();
  });
});
