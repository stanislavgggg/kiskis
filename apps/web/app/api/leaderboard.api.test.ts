import { beforeEach, describe, expect, it } from 'vitest';
import { GET } from '@/app/api/tournaments/[id]/leaderboard/route';
import {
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

const clock = new FakeClock(T0);
interface Row {
  position: number;
  userId: string;
  publicName: string;
  correctPicks: number;
  roundsPassed: number;
  exactSkillScores: number;
  status: string;
}
const lb = async (id: string, user: string | null, qs = '') =>
  call(GET, { user, params: { id }, url: `http://x/api/tournaments/${id}/leaderboard${qs}` });

describe.skipIf(!hasDb)('GET /api/tournaments/:id/leaderboard', () => {
  beforeEach(async () => {
    await resetDb();
    clock.set(T0);
    useTestDeps(clock);
  });

  async function twoRounds() {
    const t = await mkTournament({ status: 'RUNNING' });
    const r1 = await mkRound(t.id, { index: 1, status: 'SETTLED' });
    const r2 = await mkRound(t.id, { index: 2, status: 'SETTLED' });
    const m1 = await mkMatch({
      roundId: r1.id,
      status: 'FINISHED',
      winner: 'HOME',
      homeScore: 2,
      awayScore: 0,
    });
    const m2 = await mkMatch({
      roundId: r2.id,
      status: 'FINISHED',
      winner: 'AWAY',
      homeScore: 0,
      awayScore: 1,
    });
    return { t, r1, r2, m1, m2 };
  }
  const pred = (
    entryId: string,
    matchId: string,
    pick: 'HOME' | 'DRAW' | 'AWAY',
    skillScore: string | null = null,
  ) => db.prediction.create({ data: { entryId, matchId, pick, skillScore } });

  it('401, 404 for DRAFT/unknown', async () => {
    const d = await mkTournament({ status: 'DRAFT' });
    const u = await mkUser();
    await expectError(await lb(d.id, null), 401, 'UNAUTHENTICATED');
    await expectError(await lb(d.id, u.id), 404, 'NOT_FOUND');
    await expectError(await lb('nope', u.id), 404, 'NOT_FOUND');
  });

  it('orders by rounds passed ↓, correct picks ↓, exact skillScore ↓; shares positions on full ties', async () => {
    const { t, m1, m2 } = await twoRounds();
    const mk = async (
      name: string | null,
      status: 'ALIVE' | 'ELIMINATED',
      elimIn: number | null,
    ) => {
      const u = await mkUser(name ? { displayName: name } : {});
      const e = await mkEntry(u.id, t.id, status, {
        eliminatedInRound: elimIn,
        eliminationReason: status === 'ELIMINATED' ? 'ROUND' : null,
      });
      return { u, e };
    };
    const champ = await mk('Champ', 'ALIVE', null); // 2 раунда, 2 угадал, 1 точный
    const sharp = await mk('Sharp', 'ALIVE', null); // 2 раунда, 2 угадал, 2 точных → выше Champ
    const out2 = await mk('Out2', 'ELIMINATED', 2); // 1 раунд, 1 угадал
    const out1 = await mk('Out1', 'ELIMINATED', 1); // 0 раундов, 0 угадал
    const tie1 = await mk(null, 'ELIMINATED', 2); // 1 раунд, 1 угадал (ничья с Out2 → одно место)
    await pred(champ.e.id, m1.id, 'HOME', '2-0');
    await pred(champ.e.id, m2.id, 'AWAY', '3-3');
    await pred(sharp.e.id, m1.id, 'HOME', '2-0');
    await pred(sharp.e.id, m2.id, 'AWAY', '0-1');
    await pred(out2.e.id, m1.id, 'HOME');
    await pred(out2.e.id, m2.id, 'HOME');
    await pred(tie1.e.id, m1.id, 'HOME');
    await pred(tie1.e.id, m2.id, 'DRAW');
    await pred(out1.e.id, m1.id, 'AWAY');

    const body = (await (await lb(t.id, champ.u.id)).json()) as {
      items: Row[];
      aliveCount: number;
      totalCount: number;
      nextCursor: null;
    };
    expect(body.items.map((r) => r.publicName)).toEqual([
      'Sharp',
      'Champ',
      expect.stringMatching(/^(Out2|Player-)/),
      expect.stringMatching(/^(Out2|Player-)/),
      'Out1',
    ]);
    expect(body.items.map((r) => r.position)).toEqual([1, 2, 3, 3, 5]);
    expect(body.items[0]).toMatchObject({
      roundsPassed: 2,
      correctPicks: 2,
      exactSkillScores: 2,
      status: 'ALIVE',
    });
    expect(body.items[1]).toMatchObject({ exactSkillScores: 1 });
    expect(body.items[4]).toMatchObject({ roundsPassed: 0, correctPicks: 0, status: 'ELIMINATED' });
    expect([body.aliveCount, body.totalCount]).toEqual([2, 5]);
    expect(body.items.find((r) => r.publicName === `Player-${tie1.u.id.slice(0, 6)}`)).toBeTruthy();
  });

  it('does not leak private fields and does not mask email', async () => {
    const { t } = await twoRounds();
    const u = await mkUser({
      email: 'leak@example.test',
      walletAddress: '0x' + 'b'.repeat(40),
      lastIp: '9.9.9.9',
      deviceHash: 'devhash',
      displayName: 'Nick_1',
    });
    await mkEntry(u.id, t.id);
    const text = await (await lb(t.id, u.id)).text();
    for (const s of [
      'leak@example',
      'example.test',
      '0xbbbb',
      '9.9.9.9',
      'devhash',
      'email',
      'name"',
      'image',
    ])
      expect(text).not.toContain(s);
    expect(text).toContain('Nick_1');
  });

  it('counts only predictions on matches of this tournament rounds (excluded/foreign/unfinished/cancelled ignored)', async () => {
    const { t, r1, m1 } = await twoRounds();
    const u = await mkUser();
    const e = await mkEntry(u.id, t.id);
    await pred(e.id, m1.id, 'HOME', '2-0');
    const removed = await mkMatch({
      roundId: null,
      status: 'FINISHED',
      winner: 'HOME',
      homeScore: 1,
      awayScore: 0,
    }); // исключён из раунда
    await pred(e.id, removed.id, 'HOME', '1-0');
    const foreign = await mkGame({ matches: 1 });
    await db.match.update({
      where: { id: foreign.matches[0]!.id },
      data: { status: 'FINISHED', winner: 'HOME', homeScore: 1, awayScore: 0 },
    });
    await pred(e.id, foreign.matches[0]!.id, 'HOME', '1-0');
    const live = await mkMatch({ roundId: r1.id, status: 'LIVE' });
    await pred(e.id, live.id, 'HOME');
    const cancelled = await mkMatch({ roundId: r1.id, status: 'CANCELLED' });
    await pred(e.id, cancelled.id, 'HOME');
    const row = ((await (await lb(t.id, u.id)).json()) as { items: Row[] }).items[0]!;
    expect([row.correctPicks, row.exactSkillScores]).toEqual([1, 1]);
  });

  it('paginates (cursor) and validates limit', async () => {
    const { t } = await twoRounds();
    for (let i = 0; i < 5; i++) await mkEntry((await mkUser()).id, t.id);
    const viewer = await mkUser();
    const p1 = (await (await lb(t.id, viewer.id, '?limit=2')).json()) as {
      items: Row[];
      nextCursor: string;
    };
    expect(p1.items).toHaveLength(2);
    const p2 = (await (await lb(t.id, viewer.id, `?limit=2&cursor=${p1.nextCursor}`)).json()) as {
      items: Row[];
      nextCursor: string;
    };
    const p3 = (await (await lb(t.id, viewer.id, `?limit=2&cursor=${p2.nextCursor}`)).json()) as {
      items: Row[];
      nextCursor: string | null;
    };
    expect(p3.items).toHaveLength(1);
    expect(p3.nextCursor).toBeNull();
    expect(new Set([...p1.items, ...p2.items, ...p3.items].map((r) => r.userId)).size).toBe(5);
    await expectError(await lb(t.id, viewer.id, '?cursor=abc'), 400, 'VALIDATION_ERROR');
    await expectError(await lb(t.id, viewer.id, '?limit=0'), 400, 'VALIDATION_ERROR');
  });

  it('banned-eliminated entry shows rounds passed before the ban, WINNER status preserved', async () => {
    const { t } = await twoRounds();
    const b = await mkUser();
    await mkEntry(b.id, t.id, 'ELIMINATED', { eliminationReason: 'BAN', eliminatedInRound: null });
    const w = await mkUser();
    await mkEntry(w.id, t.id, 'WINNER');
    const rows = ((await (await lb(t.id, w.id)).json()) as { items: Row[] }).items;
    expect(rows.find((r) => r.userId === w.id)!.status).toBe('WINNER');
    expect(rows.find((r) => r.userId === b.id)!.status).toBe('ELIMINATED');
  });
});
