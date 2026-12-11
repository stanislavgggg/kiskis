import { beforeEach, describe, expect, it } from 'vitest';
import { GET as listGET } from '@/app/api/tournaments/route';
import { GET as detailGET } from '@/app/api/tournaments/[id]/route';
import { POST as joinPOST } from '@/app/api/tournaments/[id]/join/route';
import { GET as meGET } from '@/app/api/tournaments/[id]/me/route';
import {
  H,
  FakeClock,
  T0,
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
import { requireAdmin } from '@/server/session';
import { api, json } from '@/server/http';

const clock = new FakeClock(T0);
const join = (id: string, user: string | null) =>
  call(joinPOST, { method: 'POST', user, params: { id } });

describe.skipIf(!hasDb)('tournaments API', () => {
  beforeEach(async () => {
    await resetDb();
    clock.set(T0);
    useTestDeps(clock);
  });

  describe('GET /api/tournaments', () => {
    it('401 without session', async () => {
      await expectError(await call(listGET), 401, 'UNAUTHENTICATED');
    });

    it('hides DRAFT, shows OPEN/RUNNING/FINISHED with counts and currentRound (min index of PENDING/LOCKED)', async () => {
      const u = await mkUser();
      await mkTournament({ status: 'DRAFT', name: 'draft' });
      const open = await mkTournament({ status: 'OPEN' });
      const running = await mkTournament({ status: 'RUNNING' });
      await mkTournament({ status: 'FINISHED' });
      await mkRound(running.id, { index: 1, status: 'SETTLED' });
      const r2 = await mkRound(running.id, { index: 2, status: 'LOCKED' });
      await mkRound(running.id, { index: 3, status: 'PENDING' });
      for (const [i, status] of (['ALIVE', 'ALIVE', 'ELIMINATED'] as const).entries()) {
        const p = await mkUser();
        await mkEntry(p.id, running.id, status);
        if (i === 0) await mkEntry(p.id, open.id, 'ELIMINATED');
      }
      const body = (await (await call(listGET, { user: u.id })).json()) as {
        items: Array<{
          id: string;
          name: string;
          status: string;
          aliveCount: number;
          totalCount: number;
          currentRound: { id: string; index: number } | null;
          asset: string;
          prizePool: string;
        }>;
        nextCursor: string | null;
      };
      expect(body.items).toHaveLength(3);
      expect(body.items.map((t) => t.name)).not.toContain('draft');
      const r = body.items.find((t) => t.id === running.id)!;
      expect([r.aliveCount, r.totalCount]).toEqual([2, 3]);
      expect(r.currentRound?.id).toBe(r2.id);
      expect(r.asset).toBe('USDT');
      expect(r.prizePool).toBe('100.00');
      expect(body.items.find((t) => t.id === open.id)!.currentRound).toBeNull();
    });

    it('paginates with limit/cursor', async () => {
      const u = await mkUser();
      for (let i = 0; i < 3; i++) await mkTournament();
      const first = (await (
        await call(listGET, { user: u.id, url: 'http://x/api/tournaments?limit=2' })
      ).json()) as { items: unknown[]; nextCursor: string };
      expect(first.items).toHaveLength(2);
      const second = (await (
        await call(listGET, {
          user: u.id,
          url: `http://x/api/tournaments?limit=2&cursor=${first.nextCursor}`,
        })
      ).json()) as { items: unknown[]; nextCursor: string | null };
      expect(second.items).toHaveLength(1);
      expect(second.nextCursor).toBeNull();
      await expectError(
        await call(listGET, { user: u.id, url: 'http://x/api/tournaments?limit=201' }),
        400,
        'VALIDATION_ERROR',
      );
    });
  });

  describe('GET /api/tournaments/:id', () => {
    it('DRAFT and unknown → 404', async () => {
      const u = await mkUser();
      const d = await mkTournament({ status: 'DRAFT' });
      await expectError(
        await call(detailGET, { user: u.id, params: { id: d.id } }),
        404,
        'NOT_FOUND',
      );
      await expectError(
        await call(detailGET, { user: u.id, params: { id: 'nope' } }),
        404,
        'NOT_FOUND',
      );
    });

    it('returns rounds/matches/winners without private data and without foreign predictions', async () => {
      const g = await mkGame({ tournament: { status: 'FINISHED' } });
      const viewer = await mkUser();
      const winner = await mkUser({
        displayName: 'Champ_1',
        email: 'secret@example.test',
        walletAddress: '0x' + 'a'.repeat(40),
        lastIp: '1.2.3.4',
        deviceHash: 'PRIVATE_DH_SENTINEL_7f3a9c',
      });
      const anon = await mkUser();
      const we = await mkEntry(winner.id, g.tournament.id, 'WINNER');
      await mkEntry(anon.id, g.tournament.id, 'WINNER');
      await db.prediction.create({
        data: { entryId: we.id, matchId: g.matches[0]!.id, pick: 'HOME' },
      });
      const res = await call(detailGET, { user: viewer.id, params: { id: g.tournament.id } });
      expect(res.status).toBe(200);
      const text = await res.text();
      const body = JSON.parse(text);
      expect(body.rounds[0].matches).toHaveLength(2);
      expect(body.winners.map((w: { publicName: string }) => w.publicName).sort()).toEqual(
        ['Champ_1', `Player-${anon.id.slice(0, 6)}`].sort(),
      );
      for (const secret of [
        'secret@example.test',
        '0x' + 'a'.repeat(40),
        '1.2.3.4',
        'PRIVATE_DH_SENTINEL_7f3a9c',
        'predictions',
        '"email"',
        'walletAddress',
        'lastIp',
        'deviceHash',
      ]) {
        expect(text).not.toContain(secret);
      }
    });
  });

  describe('POST /api/tournaments/:id/join (BE-13)', () => {
    it('401 without session', async () => {
      const t = await mkTournament();
      await expectError(await join(t.id, null), 401, 'UNAUTHENTICATED');
    });

    it('OPEN: creates ALIVE entry; repeat → 409 ALREADY_JOINED', async () => {
      const u = await mkUser();
      const t = await mkTournament();
      const res = await join(t.id, u.id);
      expect(res.status).toBe(200);
      expect(((await res.json()) as { entry: { status: string } }).entry.status).toBe('ALIVE');
      await expectError(await join(t.id, u.id), 409, 'ALREADY_JOINED');
      expect(await db.entry.count()).toBe(1);
    });

    it('DRAFT → 404 NOT_FOUND; RUNNING/FINISHED → 409 TOURNAMENT_NOT_OPEN', async () => {
      const u = await mkUser();
      await expectError(
        await join((await mkTournament({ status: 'DRAFT' })).id, u.id),
        404,
        'NOT_FOUND',
      );
      await expectError(
        await join((await mkTournament({ status: 'RUNNING' })).id, u.id),
        409,
        'TOURNAMENT_NOT_OPEN',
      );
      await expectError(
        await join((await mkTournament({ status: 'FINISHED' })).id, u.id),
        409,
        'TOURNAMENT_NOT_OPEN',
      );
      await expectError(await join('missing', u.id), 404, 'NOT_FOUND');
      expect(await db.entry.count()).toBe(0);
    });

    it('ALIVE in another OPEN/RUNNING tournament → 409 ACTIVE_TOURNAMENT_EXISTS', async () => {
      const u = await mkUser();
      const a = await mkTournament();
      const b = await mkTournament();
      await mkEntry(u.id, a.id);
      await expectError(await join(b.id, u.id), 409, 'ACTIVE_TOURNAMENT_EXISTS');
      const running = await mkTournament({ status: 'RUNNING' });
      const u2 = await mkUser();
      await mkEntry(u2.id, running.id);
      await expectError(await join(b.id, u2.id), 409, 'ACTIVE_TOURNAMENT_EXISTS');
    });

    it('ELIMINATED (incl. by BAN) or WINNER of finished tournament may join another (SPEC §9 п.6)', async () => {
      const open = await mkTournament();
      const eliminated = await mkUser();
      await mkEntry(eliminated.id, (await mkTournament({ status: 'RUNNING' })).id, 'ELIMINATED', {
        eliminationReason: 'ROUND',
        eliminatedInRound: 1,
      });
      const banElim = await mkUser();
      await mkEntry(banElim.id, (await mkTournament({ status: 'RUNNING' })).id, 'ELIMINATED', {
        eliminationReason: 'BAN',
      });
      const winner = await mkUser();
      await mkEntry(winner.id, (await mkTournament({ status: 'FINISHED' })).id, 'WINNER');
      for (const u of [eliminated, banElim, winner])
        expect((await join(open.id, u.id)).status).toBe(200);
    });

    it('ALIVE entry in a FINISHED tournament does not block (not an active tournament)', async () => {
      const u = await mkUser();
      await mkEntry(u.id, (await mkTournament({ status: 'FINISHED' })).id, 'ALIVE');
      expect((await join((await mkTournament()).id, u.id)).status).toBe(200);
    });

    it('banned → 403 USER_BANNED; after unban joins', async () => {
      const u = await mkUser({ isBanned: true });
      const t = await mkTournament();
      await expectError(await join(t.id, u.id), 403, 'USER_BANNED');
      expect(await db.entry.count()).toBe(0);
      await db.user.update({ where: { id: u.id }, data: { isBanned: false } });
      expect((await join(t.id, u.id)).status).toBe(200);
    });

    it('double click (parallel): exactly one entry', async () => {
      const u = await mkUser();
      const t = await mkTournament();
      const res = await Promise.all(Array.from({ length: 5 }, () => join(t.id, u.id)));
      const statuses = res.map((r) => r.status).sort();
      expect(statuses).toEqual([200, 409, 409, 409, 409]);
      expect(await db.entry.count()).toBe(1);
    });

    it('parallel join into two tournaments: only one active entry', async () => {
      const u = await mkUser();
      const a = await mkTournament();
      const b = await mkTournament();
      const res = await Promise.all([
        join(a.id, u.id),
        join(b.id, u.id),
        join(a.id, u.id),
        join(b.id, u.id),
      ]);
      expect(res.every((r) => r.status === 200 || r.status === 409)).toBe(true);
      expect(await db.entry.count({ where: { userId: u.id, status: 'ALIVE' } })).toBe(1);
    });
  });

  describe('GET /api/tournaments/:id/me', () => {
    it('own entry with own predictions; 404 without entry; other players data never shown', async () => {
      const g = await mkGame();
      const me = await mkUser();
      const other = await mkUser();
      const outsider = await mkUser();
      const e = await mkEntry(me.id, g.tournament.id);
      const oe = await mkEntry(other.id, g.tournament.id);
      await db.prediction.create({
        data: { entryId: e.id, matchId: g.matches[0]!.id, pick: 'HOME', skillScore: '1-0' },
      });
      await db.prediction.create({
        data: { entryId: oe.id, matchId: g.matches[0]!.id, pick: 'AWAY' },
      });
      const body = (await (
        await call(meGET, { user: me.id, params: { id: g.tournament.id } })
      ).json()) as {
        status: string;
        eliminationReason: unknown;
        predictions: Array<{ pick: string; matchId: string; roundId: string }>;
      };
      expect(body.status).toBe('ALIVE');
      expect(body.eliminationReason).toBeNull();
      expect(body.predictions).toHaveLength(1);
      expect(body.predictions[0]).toMatchObject({ pick: 'HOME', roundId: g.round.id });
      await expectError(
        await call(meGET, { user: outsider.id, params: { id: g.tournament.id } }),
        404,
        'NOT_FOUND',
      );
      await expectError(
        await call(meGET, { user: null, params: { id: g.tournament.id } }),
        401,
        'UNAUTHENTICATED',
      );
    });

    it('DRAFT → 404', async () => {
      const u = await mkUser();
      const d = await mkTournament({ status: 'DRAFT' });
      await mkEntry(u.id, d.id);
      await expectError(await call(meGET, { user: u.id, params: { id: d.id } }), 404, 'NOT_FOUND');
    });
  });
});

describe.skipIf(!hasDb)('requireAdmin (guard for admin routes)', () => {
  const adminRoute = api(async (ctx) => {
    await requireAdmin(ctx);
    return json({ ok: true });
  });
  beforeEach(async () => {
    await resetDb();
    useTestDeps(clock);
  });
  it('401 no session, 403 FORBIDDEN for player, 200 for admin; role is read from DB each request', async () => {
    const p = await mkUser();
    await expectError(await call(adminRoute), 401, 'UNAUTHENTICATED');
    await expectError(await call(adminRoute, { user: p.id }), 403, 'FORBIDDEN');
    await db.user.update({ where: { id: p.id }, data: { role: 'ADMIN' } });
    expect((await call(adminRoute, { user: p.id })).status).toBe(200);
    await db.user.update({ where: { id: p.id }, data: { role: 'PLAYER' } });
    await expectError(await call(adminRoute, { user: p.id }), 403, 'FORBIDDEN');
  });
});

void H;
void mkMatch;
