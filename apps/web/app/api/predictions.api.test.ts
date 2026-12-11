import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { PUT } from '@/app/api/rounds/[roundId]/predictions/route';
import {
  H,
  FakeClock,
  T0,
  at,
  call,
  db,
  expectError,
  hasDb,
  mkEntry,
  mkGame,
  mkTrackingLink,
  mkUser,
  resetDb,
  useTestDeps,
} from '@/server/testing/db';

const clock = new FakeClock(T0);
const put = (
  roundId: string,
  user: string | null,
  predictions: unknown[],
  headers?: Record<string, string>,
) => call(PUT, { method: 'PUT', user, body: { predictions }, params: { roundId }, headers });

describe.skipIf(!hasDb)('PUT /api/rounds/:roundId/predictions', () => {
  beforeEach(async () => {
    await resetDb();
    clock.set(T0);
    useTestDeps(clock);
  });
  afterAll(() => db.$disconnect());

  async function setup(opts: Parameters<typeof mkGame>[0] = {}) {
    const g = await mkGame(opts);
    const user = await mkUser();
    const entry = await mkEntry(user.id, g.tournament.id);
    return { ...g, user, entry };
  }

  it('401 without session', async () => {
    const { round, matches } = await setup();
    await expectError(
      await put(round.id, null, [{ matchId: matches[0]!.id, pick: 'HOME' }]),
      401,
      'UNAUTHENTICATED',
    );
  });

  it('400 on invalid body / malformed JSON', async () => {
    const { round, user } = await setup();
    await expectError(await put(round.id, user.id, []), 400, 'VALIDATION_ERROR');
    const res = await PUT(
      new Request('http://x/api', {
        method: 'PUT',
        headers: { 'x-test-user': user.id },
        body: '{oops',
      }),
      { params: Promise.resolve({ roundId: round.id }) },
    );
    await expectError(res, 400, 'VALIDATION_ERROR');
  });

  it('404 for unknown round and for round of DRAFT tournament', async () => {
    const { user } = await setup();
    await expectError(
      await put('nope', user.id, [{ matchId: 'm', pick: 'HOME' }]),
      404,
      'NOT_FOUND',
    );
    const draft = await mkGame({ tournament: { status: 'DRAFT' } });
    await expectError(
      await put(draft.round.id, user.id, [{ matchId: draft.matches[0]!.id, pick: 'HOME' }]),
      404,
      'NOT_FOUND',
    );
  });

  describe('deadline (Clock)', () => {
    it('lockAt − 1s: accepted', async () => {
      const { round, matches, user } = await setup();
      clock.set(at(-1000, round.lockAt));
      const res = await put(round.id, user.id, [{ matchId: matches[0]!.id, pick: 'HOME' }]);
      expect(res.status).toBe(200);
      expect(await db.prediction.count()).toBe(1);
    });

    it('lockAt exactly and lockAt + 1s: 422 ROUND_LOCKED, DB unchanged', async () => {
      const { round, matches, user } = await setup();
      for (const off of [0, 1000]) {
        clock.set(at(off, round.lockAt));
        await expectError(
          await put(round.id, user.id, [{ matchId: matches[0]!.id, pick: 'HOME' }]),
          422,
          'ROUND_LOCKED',
        );
      }
      expect(await db.prediction.count()).toBe(0);
    });

    it('decided by Clock even if worker has not moved round to LOCKED', async () => {
      const { round, matches, user } = await setup();
      expect(round.status).toBe('PENDING');
      clock.set(at(1000, round.lockAt));
      await expectError(
        await put(round.id, user.id, [{ matchId: matches[0]!.id, pick: 'HOME' }]),
        422,
        'ROUND_LOCKED',
      );
    });

    it('locked change is rejected and keeps the old pick', async () => {
      const { round, matches, user } = await setup();
      await put(round.id, user.id, [{ matchId: matches[0]!.id, pick: 'HOME' }]);
      clock.set(at(0, round.lockAt));
      await expectError(
        await put(round.id, user.id, [{ matchId: matches[0]!.id, pick: 'AWAY' }]),
        422,
        'ROUND_LOCKED',
      );
      expect((await db.prediction.findFirstOrThrow()).pick).toBe('HOME');
    });

    it('round with status LOCKED/SETTLED is closed even if Clock is before lockAt', async () => {
      const { round, matches, user } = await setup();
      await db.round.update({ where: { id: round.id }, data: { status: 'LOCKED' } });
      await expectError(
        await put(round.id, user.id, [{ matchId: matches[0]!.id, pick: 'HOME' }]),
        422,
        'ROUND_LOCKED',
      );
    });

    it('postponed round (back to PENDING, new lockAt) accepts again, predictions preserved', async () => {
      const { round, matches, user } = await setup();
      await put(round.id, user.id, [{ matchId: matches[0]!.id, pick: 'HOME' }]);
      clock.set(at(1000, round.lockAt));
      await db.round.update({
        where: { id: round.id },
        data: { lockAt: at(5 * H), status: 'PENDING', postponedAt: clock.now() },
      });
      const res = await put(round.id, user.id, [{ matchId: matches[0]!.id, pick: 'AWAY' }]);
      expect(res.status).toBe(200);
      expect(await db.prediction.count()).toBe(1);
    });
  });

  describe('double click / idempotency', () => {
    it('same prediction twice: one record, second is idempotent', async () => {
      const { round, matches, user } = await setup();
      const p = [{ matchId: matches[0]!.id, pick: 'HOME', skillScore: '2-0' }];
      expect((await put(round.id, user.id, p)).status).toBe(200);
      const before = await db.prediction.findFirstOrThrow();
      expect((await put(round.id, user.id, p)).status).toBe(200);
      const after = await db.prediction.findFirstOrThrow();
      expect(await db.prediction.count()).toBe(1);
      expect(after.id).toBe(before.id);
    });

    it('parallel identical requests: one record, no 500', async () => {
      const { round, matches, user } = await setup();
      const p = [
        { matchId: matches[0]!.id, pick: 'HOME' },
        { matchId: matches[1]!.id, pick: 'AWAY' },
      ];
      const res = await Promise.all(Array.from({ length: 6 }, () => put(round.id, user.id, p)));
      expect(res.map((r) => r.status)).toEqual(Array(6).fill(200));
      expect(await db.prediction.count()).toBe(2);
    });

    it('parallel conflicting picks: one record per match, no 500', async () => {
      const { round, matches, user } = await setup();
      const res = await Promise.all(
        (['HOME', 'AWAY', 'DRAW', 'HOME'] as const).map((pick) =>
          put(round.id, user.id, [{ matchId: matches[0]!.id, pick }]),
        ),
      );
      expect(res.every((r) => r.status === 200)).toBe(true);
      expect(await db.prediction.count()).toBe(1);
    });
  });

  it('change before lockAt (upsert): pick and skillScore updated, updatedAt moves, no new record', async () => {
    const { round, matches, user } = await setup();
    const m = matches[0]!.id;
    await put(round.id, user.id, [{ matchId: m, pick: 'HOME', skillScore: '1-0' }]);
    const first = await db.prediction.findFirstOrThrow();
    await new Promise((r) => setTimeout(r, 15));
    const res = await put(round.id, user.id, [{ matchId: m, pick: 'AWAY', skillScore: '0-3' }]);
    expect(res.status).toBe(200);
    const row = await db.prediction.findFirstOrThrow();
    expect(await db.prediction.count()).toBe(1);
    expect([row.pick, row.skillScore]).toEqual(['AWAY', '0-3']);
    expect(row.updatedAt.getTime()).toBeGreaterThan(first.updatedAt.getTime());
    // skillScore можно убрать
    await put(round.id, user.id, [{ matchId: m, pick: 'AWAY' }]);
    expect((await db.prediction.findFirstOrThrow()).skillScore).toBeNull();
  });

  it('partial submission is allowed (subset of matches)', async () => {
    const { round, matches, user } = await setup({ matches: 3 });
    expect((await put(round.id, user.id, [{ matchId: matches[1]!.id, pick: 'DRAW' }])).status).toBe(
      200,
    );
    expect(await db.prediction.count()).toBe(1);
  });

  describe('access rules', () => {
    it('banned: 403 USER_BANNED, saved data kept; after unban accepted (instantly, role/ban read from DB)', async () => {
      const { round, matches, user } = await setup();
      await put(round.id, user.id, [{ matchId: matches[0]!.id, pick: 'HOME' }]);
      await db.user.update({ where: { id: user.id }, data: { isBanned: true } });
      await expectError(
        await put(round.id, user.id, [{ matchId: matches[1]!.id, pick: 'HOME' }]),
        403,
        'USER_BANNED',
      );
      expect(await db.prediction.count()).toBe(1);
      await db.user.update({ where: { id: user.id }, data: { isBanned: false } });
      expect(
        (await put(round.id, user.id, [{ matchId: matches[1]!.id, pick: 'HOME' }])).status,
      ).toBe(200);
    });

    it('not a participant: 403 NOT_PARTICIPANT', async () => {
      const { round, matches } = await setup();
      const stranger = await mkUser();
      await expectError(
        await put(round.id, stranger.id, [{ matchId: matches[0]!.id, pick: 'HOME' }]),
        403,
        'NOT_PARTICIPANT',
      );
    });

    it.each(['ELIMINATED', 'WINNER'] as const)('entry %s: 422 ENTRY_ELIMINATED', async (status) => {
      const { round, matches, entry, user } = await setup();
      await db.entry.update({ where: { id: entry.id }, data: { status } });
      await expectError(
        await put(round.id, user.id, [{ matchId: matches[0]!.id, pick: 'HOME' }]),
        422,
        'ENTRY_ELIMINATED',
      );
      expect(await db.prediction.count()).toBe(0);
    });

    it("another player's entry is never touched: each user writes only to their own Entry", async () => {
      const { round, matches, entry, tournament } = await setup();
      const other = await mkUser();
      const otherEntry = await mkEntry(other.id, tournament.id);
      await put(round.id, other.id, [{ matchId: matches[0]!.id, pick: 'AWAY' }]);
      expect(await db.prediction.count({ where: { entryId: entry.id } })).toBe(0);
      expect(await db.prediction.count({ where: { entryId: otherEntry.id } })).toBe(1);
    });

    it('order of checks: USER_BANNED before NOT_PARTICIPANT before ENTRY_ELIMINATED before ROUND_LOCKED', async () => {
      const { round, matches, entry, user } = await setup();
      clock.set(at(1, round.lockAt));
      await db.entry.update({ where: { id: entry.id }, data: { status: 'ELIMINATED' } });
      await expectError(
        await put(round.id, user.id, [{ matchId: matches[0]!.id, pick: 'HOME' }]),
        422,
        'ENTRY_ELIMINATED',
      );
      await db.entry.delete({ where: { id: entry.id } });
      await expectError(
        await put(round.id, user.id, [{ matchId: matches[0]!.id, pick: 'HOME' }]),
        403,
        'NOT_PARTICIPANT',
      );
      await db.user.update({ where: { id: user.id }, data: { isBanned: true } });
      await expectError(
        await put(round.id, user.id, [{ matchId: matches[0]!.id, pick: 'HOME' }]),
        403,
        'USER_BANNED',
      );
    });
  });

  describe('match rules', () => {
    it('match from another round: 422 MATCH_NOT_IN_ROUND (also unassigned match)', async () => {
      const { round, tournament, user } = await setup();
      const other = await mkGame();
      await expectError(
        await put(round.id, user.id, [{ matchId: other.matches[0]!.id, pick: 'HOME' }]),
        422,
        'MATCH_NOT_IN_ROUND',
      );
      const { mkMatch } = await import('@/server/testing/db');
      const free = await mkMatch();
      await expectError(
        await put(round.id, user.id, [{ matchId: free.id, pick: 'HOME' }]),
        422,
        'MATCH_NOT_IN_ROUND',
      );
      expect(tournament).toBeTruthy();
    });

    it.each(['CANCELLED', 'FINISHED'] as const)(
      '%s match: 422 MATCH_NOT_PREDICTABLE',
      async (status) => {
        const { round, matches, user } = await setup();
        await db.match.update({
          where: { id: matches[0]!.id },
          data: { status, winner: status === 'FINISHED' ? 'HOME' : null },
        });
        await expectError(
          await put(round.id, user.id, [{ matchId: matches[0]!.id, pick: 'HOME' }]),
          422,
          'MATCH_NOT_PREDICTABLE',
        );
      },
    );

    it('batch is atomic: one bad item → nothing saved', async () => {
      const { round, matches, user } = await setup();
      await db.match.update({ where: { id: matches[1]!.id }, data: { status: 'CANCELLED' } });
      await expectError(
        await put(round.id, user.id, [
          { matchId: matches[0]!.id, pick: 'HOME' },
          { matchId: matches[1]!.id, pick: 'HOME' },
        ]),
        422,
        'MATCH_NOT_PREDICTABLE',
      );
      expect(await db.prediction.count()).toBe(0);
    });

    it('DRAW: allowed for football, 422 PICK_NOT_ALLOWED for basketball (nothing saved)', async () => {
      const f = await setup();
      expect(
        (await put(f.round.id, f.user.id, [{ matchId: f.matches[0]!.id, pick: 'DRAW' }])).status,
      ).toBe(200);
      const b = await setup({ sport: 'BASKETBALL' });
      await expectError(
        await put(b.round.id, b.user.id, [{ matchId: b.matches[0]!.id, pick: 'DRAW' }]),
        422,
        'PICK_NOT_ALLOWED',
      );
      expect(await db.prediction.count({ where: { entryId: b.entry.id } })).toBe(0);
      expect(
        (await put(b.round.id, b.user.id, [{ matchId: b.matches[0]!.id, pick: 'HOME' }])).status,
      ).toBe(200);
    });
  });

  describe('skillScore (BE-12)', () => {
    it.each(['2-0', '0-0', '999-999'])('football accepts %s', async (s) => {
      const { round, matches, user } = await setup();
      expect(
        (await put(round.id, user.id, [{ matchId: matches[0]!.id, pick: 'HOME', skillScore: s }]))
          .status,
      ).toBe(200);
      expect((await db.prediction.findFirstOrThrow()).skillScore).toBe(s);
    });

    it.each(['abc', '<script>', '1000-0', '-1-2', '2:0', ' 2-0', '2-0 ', ''])(
      'rejects %j with 400',
      async (s) => {
        const { round, matches, user } = await setup();
        await expectError(
          await put(round.id, user.id, [{ matchId: matches[0]!.id, pick: 'HOME', skillScore: s }]),
          400,
          'VALIDATION_ERROR',
        );
        expect(await db.prediction.count()).toBe(0);
      },
    );

    it('basketball: 101-98 ok, equal score 100-100 → 400, nothing saved', async () => {
      const { round, matches, user } = await setup({ sport: 'BASKETBALL' });
      await expectError(
        await put(round.id, user.id, [
          { matchId: matches[0]!.id, pick: 'HOME', skillScore: '100-100' },
        ]),
        400,
        'VALIDATION_ERROR',
      );
      expect(await db.prediction.count()).toBe(0);
      expect(
        (
          await put(round.id, user.id, [
            { matchId: matches[0]!.id, pick: 'HOME', skillScore: '101-98' },
          ])
        ).status,
      ).toBe(200);
    });
  });

  describe('qualification (2nd prediction)', () => {
    it('sets qualifiedAt and qualifiedCount+1 exactly once; edits and later predictions do not repeat it', async () => {
      const link = await mkTrackingLink();
      const { round, matches, user } = await setup({ matches: 3 });
      await db.user.update({ where: { id: user.id }, data: { trackingLinkId: link.id } });

      await put(round.id, user.id, [{ matchId: matches[0]!.id, pick: 'HOME' }]);
      expect((await db.user.findUniqueOrThrow({ where: { id: user.id } })).qualifiedAt).toBeNull();
      // правка существующего — не считается
      await put(round.id, user.id, [{ matchId: matches[0]!.id, pick: 'AWAY' }]);
      expect((await db.user.findUniqueOrThrow({ where: { id: user.id } })).qualifiedAt).toBeNull();
      expect(
        (await db.trackingLink.findUniqueOrThrow({ where: { id: link.id } })).qualifiedCount,
      ).toBe(0);

      clock.set(at(H));
      await put(round.id, user.id, [{ matchId: matches[1]!.id, pick: 'HOME' }]);
      const u = await db.user.findUniqueOrThrow({ where: { id: user.id } });
      expect(u.qualifiedAt?.toISOString()).toBe(at(H).toISOString());
      expect(
        (await db.trackingLink.findUniqueOrThrow({ where: { id: link.id } })).qualifiedCount,
      ).toBe(1);

      clock.set(at(H + 1000));
      await put(round.id, user.id, [{ matchId: matches[2]!.id, pick: 'HOME' }]);
      expect(
        (await db.user.findUniqueOrThrow({ where: { id: user.id } })).qualifiedAt?.toISOString(),
      ).toBe(at(H).toISOString());
      expect(
        (await db.trackingLink.findUniqueOrThrow({ where: { id: link.id } })).qualifiedCount,
      ).toBe(1);
    });

    it('two predictions in one request qualify; parallel requests count once', async () => {
      const link = await mkTrackingLink();
      const { round, matches, user } = await setup();
      await db.user.update({ where: { id: user.id }, data: { trackingLinkId: link.id } });
      const both = [
        { matchId: matches[0]!.id, pick: 'HOME' },
        { matchId: matches[1]!.id, pick: 'AWAY' },
      ];
      await Promise.all([
        put(round.id, user.id, both),
        put(round.id, user.id, both),
        put(round.id, user.id, both),
      ]);
      expect(
        (await db.trackingLink.findUniqueOrThrow({ where: { id: link.id } })).qualifiedCount,
      ).toBe(1);
    });

    it('counts predictions across tournaments; user without tracking link still gets qualifiedAt', async () => {
      const a = await setup({ matches: 1 });
      await put(a.round.id, a.user.id, [{ matchId: a.matches[0]!.id, pick: 'HOME' }]);
      // вторая попытка выбыть и вступить в другой турнир
      await db.entry.update({ where: { id: a.entry.id }, data: { status: 'ELIMINATED' } });
      const b = await mkGame({ matches: 1 });
      await mkEntry(a.user.id, b.tournament.id);
      await put(b.round.id, a.user.id, [{ matchId: b.matches[0]!.id, pick: 'HOME' }]);
      expect(
        (await db.user.findUniqueOrThrow({ where: { id: a.user.id } })).qualifiedAt,
      ).not.toBeNull();
    });

    it('rejected request does not qualify', async () => {
      const { round, matches, user } = await setup();
      await put(round.id, user.id, [{ matchId: matches[0]!.id, pick: 'HOME' }]);
      await db.match.update({ where: { id: matches[1]!.id }, data: { status: 'CANCELLED' } });
      await put(round.id, user.id, [{ matchId: matches[1]!.id, pick: 'HOME' }]);
      expect((await db.user.findUniqueOrThrow({ where: { id: user.id } })).qualifiedAt).toBeNull();
    });
  });

  it('updates lastIp and deviceHash of the caller', async () => {
    const { round, matches, user } = await setup();
    await put(round.id, user.id, [{ matchId: matches[0]!.id, pick: 'HOME' }], {
      'x-forwarded-for': '203.0.113.9, 10.0.0.1',
      'x-device-id': 'dev-1',
    });
    const u = await db.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(u.lastIp).toBe('203.0.113.9');
    expect(u.deviceHash).toMatch(/^[a-f0-9]{32}$/);
  });
});
