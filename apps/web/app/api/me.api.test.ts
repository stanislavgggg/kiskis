import { beforeEach, describe, expect, it } from 'vitest';
import { GET, PATCH } from '@/app/api/me/route';
import {
  FakeClock,
  T0,
  call,
  db,
  expectError,
  hasDb,
  mkEntry,
  mkTournament,
  mkTrackingLink,
  mkUser,
  resetDb,
  useTestDeps,
} from '@/server/testing/db';

const clock = new FakeClock(T0);
const WALLET = '0x' + 'a'.repeat(40);
const WALLET2 = '0x' + 'b'.repeat(40);
const patch = (user: string | null, body: unknown) => call(PATCH, { method: 'PATCH', user, body });

describe.skipIf(!hasDb)('/api/me', () => {
  beforeEach(async () => {
    await resetDb();
    clock.set(T0);
    useTestDeps(clock);
  });

  it('GET: 401 without session', async () => {
    await expectError(await call(GET), 401, 'UNAUTHENTICATED');
  });

  it('GET: profile with entries, payouts (amount+asset), tracking link, publicName; banned user can still read', async () => {
    const link = await mkTrackingLink({ code: 'ABC123' });
    const u = await mkUser({ trackingLinkId: link.id, isBanned: true });
    const t = await mkTournament({ status: 'FINISHED', prizePerWinner: '50.00' });
    await mkEntry(u.id, t.id, 'ELIMINATED', { eliminationReason: 'BAN', eliminatedInRound: 2 });
    await db.payout.create({
      data: {
        userId: u.id,
        tournamentId: t.id,
        walletAddress: WALLET,
        amount: '50.00',
        status: 'PAID',
        paidAt: T0,
      },
    });
    const res = await call(GET, { user: u.id });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      id: u.id,
      email: u.email,
      displayName: null,
      publicName: `Player-${u.id.slice(0, 6)}`,
      role: 'PLAYER',
      walletAddress: null,
      isBanned: true,
      qualifiedAt: null,
      trackingLink: { code: 'ABC123' },
      entries: [
        {
          tournamentId: t.id,
          status: 'ELIMINATED',
          eliminatedInRound: 2,
          eliminationReason: 'BAN',
        },
      ],
      payouts: [
        {
          kind: 'TOURNAMENT',
          tournamentId: t.id,
          seasonId: null,
          amount: '50.00',
          asset: 'USDT',
          status: 'PAID',
          paidAt: T0.toISOString(),
        },
      ],
    });
  });

  it('GET: user without email (Telegram) works', async () => {
    const u = await db.user.create({ data: {} });
    const body = (await (await call(GET, { user: u.id })).json()) as { email: unknown };
    expect(body.email).toBeNull();
  });

  describe('PATCH displayName', () => {
    it('sets nick, stores lower-case key; own nick in another case → 200; null resets', async () => {
      const u = await mkUser();
      const res = await patch(u.id, { displayName: 'NeoPlayer' });
      expect(res.status).toBe(200);
      expect(((await res.json()) as { publicName: string }).publicName).toBe('NeoPlayer');
      expect((await db.user.findUniqueOrThrow({ where: { id: u.id } })).displayNameKey).toBe(
        'neoplayer',
      );
      expect((await patch(u.id, { displayName: 'NEOPLAYER' })).status).toBe(200);
      expect((await db.user.findUniqueOrThrow({ where: { id: u.id } })).displayNameKey).toBe(
        'neoplayer',
      );
      const reset = (await (await patch(u.id, { displayName: null })).json()) as {
        displayName: null;
        publicName: string;
      };
      expect(reset.displayName).toBeNull();
      expect(reset.publicName).toBe(`Player-${u.id.slice(0, 6)}`);
      expect((await db.user.findUniqueOrThrow({ where: { id: u.id } })).displayNameKey).toBeNull();
    });

    it.each(['ab', 'a'.repeat(25), 'with space', 'юзер', 'bad-dash', ''])(
      'rejects %j with 400',
      async (name) => {
        const u = await mkUser();
        await expectError(await patch(u.id, { displayName: name }), 400, 'VALIDATION_ERROR');
      },
    );

    it('taken by another (case-insensitive) → 409 DISPLAY_NAME_TAKEN', async () => {
      const a = await mkUser();
      const b = await mkUser();
      await patch(a.id, { displayName: 'Taken_One' });
      await expectError(await patch(b.id, { displayName: 'taken_one' }), 409, 'DISPLAY_NAME_TAKEN');
    });

    it('race for the same nick: one 200, others 409 (never 500)', async () => {
      const users = await Promise.all(Array.from({ length: 5 }, () => mkUser()));
      const res = await Promise.all(users.map((u) => patch(u.id, { displayName: 'Racer' })));
      expect(res.map((r) => r.status).sort()).toEqual([200, 409, 409, 409, 409]);
    });
  });

  describe('PATCH validation', () => {
    it('401; empty body / unknown field / bad wallet → 400', async () => {
      const u = await mkUser();
      await expectError(await patch(null, { displayName: 'Nick' }), 401, 'UNAUTHENTICATED');
      await expectError(await patch(u.id, {}), 400, 'VALIDATION_ERROR');
      await expectError(await patch(u.id, { role: 'ADMIN' }), 400, 'VALIDATION_ERROR');
      await expectError(
        await patch(u.id, { walletAddress: 'not-a-wallet' }),
        400,
        'VALIDATION_ERROR',
      );
      expect((await db.user.findUniqueOrThrow({ where: { id: u.id } })).role).toBe('PLAYER');
    });
  });

  describe('wallet and deferred Payout (SPEC §2.7)', () => {
    async function winner(opts: { prizePerWinner?: string | null; banned?: boolean } = {}) {
      const u = await mkUser({ isBanned: opts.banned ?? false });
      const t = await mkTournament({
        status: 'FINISHED',
        prizePerWinner: opts.prizePerWinner === undefined ? '50.00' : opts.prizePerWinner,
      });
      await mkEntry(u.id, t.id, 'WINNER');
      return { u, t };
    }

    it('first wallet of a WINNER creates PENDING payout with fixed prizePerWinner and wallet snapshot', async () => {
      const { u, t } = await winner();
      const res = await patch(u.id, { walletAddress: WALLET });
      expect(res.status).toBe(200);
      const body = (await res.json()) as { payouts: unknown[]; walletAddress: string };
      expect(body.walletAddress).toBe(WALLET);
      const p = await db.payout.findFirstOrThrow({ where: { userId: u.id } });
      expect([p.tournamentId, p.amount.toFixed(2), p.status, p.walletAddress]).toEqual([
        t.id,
        '50.00',
        'PENDING',
        WALLET,
      ]);
      expect(body.payouts).toHaveLength(1);
    });

    it('changing wallet later does not change existing payout snapshot and does not duplicate it', async () => {
      const { u } = await winner();
      await patch(u.id, { walletAddress: WALLET });
      await patch(u.id, { walletAddress: WALLET2 });
      const all = await db.payout.findMany();
      expect(all).toHaveLength(1);
      expect(all[0]!.walletAddress).toBe(WALLET);
      expect((await db.user.findUniqueOrThrow({ where: { id: u.id } })).walletAddress).toBe(
        WALLET2,
      );
    });

    it('no payout for non-winners, banned users, or tournaments without fixed prize', async () => {
      const plain = await mkUser();
      await patch(plain.id, { walletAddress: WALLET });
      const loser = await mkUser();
      await mkEntry(
        loser.id,
        (await mkTournament({ status: 'FINISHED', prizePerWinner: '50.00' })).id,
        'ELIMINATED',
      );
      await patch(loser.id, { walletAddress: WALLET });
      const banned = await winner({ banned: true });
      await patch(banned.u.id, { walletAddress: WALLET });
      const nofix = await winner({ prizePerWinner: null });
      await patch(nofix.u.id, { walletAddress: WALLET });
      expect(await db.payout.count()).toBe(0);
    });

    it('wallet and nick in one request; payout created in same call', async () => {
      const { u } = await winner();
      const res = await patch(u.id, { walletAddress: WALLET, displayName: 'Both_Fields' });
      expect(res.status).toBe(200);
      expect(await db.payout.count()).toBe(1);
    });

    it('failed nick update (taken) does not set wallet/payout (atomic)', async () => {
      const other = await mkUser();
      await patch(other.id, { displayName: 'Busy' });
      const { u } = await winner();
      await expectError(
        await patch(u.id, { walletAddress: WALLET, displayName: 'busy' }),
        409,
        'DISPLAY_NAME_TAKEN',
      );
      expect((await db.user.findUniqueOrThrow({ where: { id: u.id } })).walletAddress).toBeNull();
      expect(await db.payout.count()).toBe(0);
    });
  });
});
