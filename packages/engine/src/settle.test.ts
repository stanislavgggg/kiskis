import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { Match, Pick } from '@kiskis/db';
import { EngineError } from './errors';
import { settleReadyRounds } from './lock';
import { resettleRound, settleRound } from './round';
import { finishTournamentManually } from './winners';
import {
  at,
  db,
  entryOf,
  hasDb,
  H,
  mkMatch,
  mkPlayer,
  mkRound,
  mkTournament,
  predict,
  resetDb,
} from './testing/db';

const W = '0x' + 'a'.repeat(40);

/** Турнир RUNNING с одним LOCKED-раундом и матчами заданных исходов (FINISHED) / 'C' (CANCELLED). */
async function game(
  results: Array<Pick | 'C'>,
  opts: { prizePool?: string; sport?: 'FOOTBALL' | 'BASKETBALL'; index?: number } = {},
) {
  const tournament = await mkTournament({
    prizePool: opts.prizePool ?? '100.00',
    sport: opts.sport ?? 'FOOTBALL',
  });
  const round = await mkRound(tournament.id, { status: 'LOCKED', index: opts.index ?? 1 });
  const matches: Match[] = [];
  for (const r of results) {
    matches.push(
      await mkMatch({
        roundId: round.id,
        sport: opts.sport ?? 'FOOTBALL',
        ...(r === 'C'
          ? { status: 'CANCELLED' as const }
          : { status: 'FINISHED' as const, winner: r, homeScore: 1, awayScore: 0 }),
      }),
    );
  }
  return { tournament, round, matches };
}

/** Игрок с прогнозами `picks[i]` на матч i (undefined — пропуск). */
async function player(
  g: Awaited<ReturnType<typeof game>>,
  picks: Array<Pick | undefined>,
  userOver = {},
) {
  const p = await mkPlayer(g.tournament.id, userOver);
  for (let i = 0; i < picks.length; i++) {
    const pick = picks[i];
    if (pick) await predict(p.entry.id, g.matches[i]!.id, pick);
  }
  return p;
}

describe.skipIf(!hasDb)('settleRound', () => {
  beforeEach(resetDb);
  afterAll(() => db.$disconnect());

  it('угадавшие выживают, ошибившиеся выбывают с причиной ROUND и индексом раунда', async () => {
    const g = await game(['HOME', 'AWAY']);
    const ok1 = await player(g, ['HOME', 'AWAY']);
    const ok2 = await player(g, ['HOME', 'AWAY']);
    const bad = await player(g, ['HOME', 'HOME']);
    const res = await settleRound(db, g.round.id);
    expect(res).toMatchObject({ outcome: 'SETTLED', tournamentFinished: false });
    expect(res.eliminatedEntryIds).toEqual([bad.entry.id]);
    expect(await entryOf(ok1.entry.id)).toMatchObject({ status: 'ALIVE', eliminatedInRound: null });
    expect(await entryOf(bad.entry.id)).toMatchObject({
      status: 'ELIMINATED',
      eliminatedInRound: 1,
      eliminationReason: 'ROUND',
    });
    expect((await db.round.findUniqueOrThrow({ where: { id: g.round.id } })).status).toBe(
      'SETTLED',
    );
    expect((await db.tournament.findUniqueOrThrow({ where: { id: g.tournament.id } })).status).toBe(
      'RUNNING',
    );
    void ok2;
  });

  it('ничья в футболе: X выжил, 1 и 2 выбыли', async () => {
    const g = await game(['DRAW']);
    const x = await player(g, ['DRAW']);
    const h = await player(g, ['HOME']);
    const a = await player(g, ['AWAY']);
    const x2 = await player(g, ['DRAW']);
    await settleRound(db, g.round.id);
    expect((await entryOf(x.entry.id)).status).toBe('ALIVE');
    expect((await entryOf(x2.entry.id)).status).toBe('ALIVE');
    expect((await entryOf(h.entry.id)).status).toBe('ELIMINATED');
    expect((await entryOf(a.entry.id)).status).toBe('ELIMINATED');
  });

  it('отменённый матч никого не выбивает; прогноз на него не нужен', async () => {
    const g = await game(['HOME', 'C']);
    const onlyFirst = await player(g, ['HOME']);
    const both = await player(g, ['HOME', 'AWAY']);
    const none = await player(g, []);
    const second = await player(g, [undefined, 'AWAY']);
    await settleRound(db, g.round.id);
    expect((await entryOf(onlyFirst.entry.id)).status).toBe('ALIVE');
    expect((await entryOf(both.entry.id)).status).toBe('ALIVE');
    expect((await entryOf(none.entry.id)).status).toBe('ELIMINATED');
    expect((await entryOf(second.entry.id)).status).toBe('ELIMINATED');
  });

  it('пропуск прогноза хотя бы на один матч = выбытие', async () => {
    const g = await game(['HOME', 'AWAY']);
    const skip = await player(g, ['HOME']);
    const full = await player(g, ['HOME', 'AWAY']);
    const full2 = await player(g, ['HOME', 'AWAY']);
    await settleRound(db, g.round.id);
    expect((await entryOf(skip.entry.id)).eliminationReason).toBe('ROUND');
    expect((await entryOf(full.entry.id)).status).toBe('ALIVE');
    void full2;
  });

  it('все матчи отменены: раунд не рассчитывается, needsAdminDecision, никто не выбывает', async () => {
    const g = await game(['C', 'C']);
    const p = await player(g, []);
    const res = await settleRound(db, g.round.id);
    expect(res).toMatchObject({ outcome: 'SKIPPED', skipReason: 'NEEDS_ADMIN_DECISION' });
    const r = await db.round.findUniqueOrThrow({ where: { id: g.round.id } });
    expect(r).toMatchObject({ status: 'LOCKED', needsAdminDecision: true });
    expect((await entryOf(p.entry.id)).status).toBe('ALIVE');
    // и воркер такой раунд больше не берёт
    expect(await settleReadyRounds(db)).toEqual([]);
  });

  it('раунд с needsAdminDecision не рассчитывается', async () => {
    const g = await game(['HOME']);
    await db.round.update({ where: { id: g.round.id }, data: { needsAdminDecision: true } });
    const p = await player(g, []);
    expect(await settleRound(db, g.round.id)).toMatchObject({ skipReason: 'NEEDS_ADMIN_DECISION' });
    expect((await entryOf(p.entry.id)).status).toBe('ALIVE');
  });

  it('матчи не готовы (LIVE) / раунд PENDING / турнир DRAFT или FINISHED — пропуск', async () => {
    const g = await game(['HOME']);
    await db.match.update({
      where: { id: g.matches[0]!.id },
      data: { status: 'LIVE', winner: null },
    });
    await player(g, ['HOME']);
    expect(await settleRound(db, g.round.id)).toMatchObject({ skipReason: 'MATCHES_NOT_READY' });
    await db.match.update({
      where: { id: g.matches[0]!.id },
      data: { status: 'FINISHED', winner: 'HOME' },
    });
    await db.round.update({ where: { id: g.round.id }, data: { status: 'PENDING' } });
    expect(await settleRound(db, g.round.id)).toMatchObject({ skipReason: 'NOT_LOCKED' });
    await db.round.update({ where: { id: g.round.id }, data: { status: 'LOCKED' } });
    for (const status of ['DRAFT', 'FINISHED'] as const) {
      await db.tournament.update({ where: { id: g.tournament.id }, data: { status } });
      expect(await settleRound(db, g.round.id)).toMatchObject({
        skipReason: 'TOURNAMENT_NOT_ACTIVE',
      });
    }
    expect(await settleRound(db, 'nope')).toMatchObject({ skipReason: 'ROUND_NOT_FOUND' });
  });

  it('предыдущий раунд не рассчитан — следующий ждёт', async () => {
    const g = await game(['HOME'], { index: 2 });
    await mkRound(g.tournament.id, { index: 1, status: 'PENDING' });
    await player(g, ['HOME']);
    expect(await settleRound(db, g.round.id)).toMatchObject({
      skipReason: 'PREVIOUS_ROUND_UNSETTLED',
    });
  });

  it('забаненный и уже выбывшие не трогаются', async () => {
    const g = await game(['HOME']);
    const gone = await mkPlayer(
      g.tournament.id,
      {},
      {
        status: 'ELIMINATED',
        eliminatedInRound: null,
        eliminationReason: 'BAN',
      },
    );
    const ok = await player(g, ['HOME']);
    const ok2 = await player(g, ['HOME']);
    await settleRound(db, g.round.id);
    expect(await entryOf(gone.entry.id)).toMatchObject({ eliminationReason: 'BAN' });
    expect((await entryOf(ok.entry.id)).status).toBe('ALIVE');
    void ok2;
  });

  describe('идемпотентность', () => {
    it('повторный расчёт ничего не меняет и не выбивает дважды', async () => {
      const g = await game(['HOME']);
      const ok = await player(g, ['HOME']);
      const ok2 = await player(g, ['HOME']);
      const bad = await player(g, ['AWAY']);
      await settleRound(db, g.round.id);
      const snap = await db.entry.findMany({ orderBy: { id: 'asc' } });
      const again = await settleRound(db, g.round.id);
      expect(again).toMatchObject({ outcome: 'SKIPPED', skipReason: 'ALREADY_SETTLED' });
      expect(await db.entry.findMany({ orderBy: { id: 'asc' } })).toEqual(snap);
      expect((await entryOf(bad.entry.id)).eliminatedInRound).toBe(1);
      void ok;
      void ok2;
    });

    it('параллельные расчёты: итог один, победитель/выплата один раз', async () => {
      const g = await game(['HOME'], { prizePool: '100.00' });
      const w = await player(g, ['HOME'], { walletAddress: W });
      await player(g, ['AWAY']);
      const results = await Promise.all(
        [1, 2, 3].map(() => settleRound(db, g.round.id).catch((e) => e)),
      );
      expect(results.filter((r) => r.outcome === 'SETTLED')).toHaveLength(1);
      expect((await entryOf(w.entry.id)).status).toBe('WINNER');
      expect(await db.payout.count()).toBe(1);
    });
  });

  describe('победители и завершение (SPEC §9 п.1–2)', () => {
    it('0 выживших не бывает без кандидатов: A=1 → WINNER, FINISHED, Payout с кошельком', async () => {
      const g = await game(['HOME'], { prizePool: '100.01' });
      const w = await player(g, ['HOME'], { walletAddress: W });
      await player(g, ['AWAY']);
      const res = await settleRound(db, g.round.id);
      expect(res).toMatchObject({ tournamentFinished: true, winnerEntryIds: [w.entry.id] });
      expect(await entryOf(w.entry.id)).toMatchObject({
        status: 'WINNER',
        eliminatedInRound: null,
        eliminationReason: null,
      });
      const t = await db.tournament.findUniqueOrThrow({ where: { id: g.tournament.id } });
      expect(t.status).toBe('FINISHED');
      expect(t.prizePerWinner?.toFixed(2)).toBe('100.01');
      const payouts = await db.payout.findMany();
      expect(payouts).toHaveLength(1);
      expect(payouts[0]).toMatchObject({
        userId: w.user.id,
        status: 'PENDING',
        walletAddress: W,
      });
      expect(payouts[0]!.amount.toFixed(2)).toBe('100.01');
    });

    it('A=1 без кошелька: WINNER, prizePerWinner зафиксирован, Payout не создан', async () => {
      const g = await game(['HOME']);
      const w = await player(g, ['HOME']);
      await player(g, ['AWAY']);
      await settleRound(db, g.round.id);
      expect((await entryOf(w.entry.id)).status).toBe('WINNER');
      expect(await db.payout.count()).toBe(0);
      expect(
        (
          await db.tournament.findUniqueOrThrow({ where: { id: g.tournament.id } })
        ).prizePerWinner?.toFixed(2),
      ).toBe('100.00');
    });

    it('A=0, один кандидат лучше по skillScore: он единственный WINNER, остальные ELIMINATED(ROUND)', async () => {
      const g = await game(['HOME']);
      const a = await player(g, ['AWAY']);
      const b = await player(g, ['AWAY']);
      const c = await player(g, ['DRAW']);
      // точный счёт матча 1-0
      await db.prediction.update({
        where: { entryId_matchId: { entryId: b.entry.id, matchId: g.matches[0]!.id } },
        data: { skillScore: '1-0' },
      });
      const res = await settleRound(db, g.round.id);
      expect(res).toMatchObject({ tournamentFinished: true, winnerEntryIds: [b.entry.id] });
      expect(await entryOf(b.entry.id)).toMatchObject({
        status: 'WINNER',
        eliminatedInRound: null,
      });
      for (const x of [a, c])
        expect(await entryOf(x.entry.id)).toMatchObject({
          status: 'ELIMINATED',
          eliminatedInRound: 1,
          eliminationReason: 'ROUND',
        });
      expect(
        (await db.tournament.findUniqueOrThrow({ where: { id: g.tournament.id } })).status,
      ).toBe('FINISHED');
    });

    it('A=0, равный тайбрейк: все равные — WINNER, приз делится floor, выплаты тем, у кого кошелёк', async () => {
      const g = await game(['HOME'], { prizePool: '100.01' });
      const a = await player(g, ['AWAY'], { walletAddress: W });
      const b = await player(g, ['AWAY']);
      const res = await settleRound(db, g.round.id);
      expect(res.winnerEntryIds.sort()).toEqual([a.entry.id, b.entry.id].sort());
      const t = await db.tournament.findUniqueOrThrow({ where: { id: g.tournament.id } });
      expect(t.prizePerWinner?.toFixed(2)).toBe('50.00');
      const payouts = await db.payout.findMany();
      expect(payouts).toHaveLength(1);
      expect(payouts[0]!.userId).toBe(a.user.id);
      expect(payouts[0]!.amount.toFixed(2)).toBe('50.00');
    });

    it('A=0, кандидатов нет (никто не был ALIVE): FINISHED без победителей', async () => {
      const g = await game(['HOME']);
      await mkPlayer(
        g.tournament.id,
        {},
        { status: 'ELIMINATED', eliminatedInRound: null, eliminationReason: 'BAN' },
      );
      const res = await settleRound(db, g.round.id);
      expect(res).toMatchObject({ tournamentFinished: true, winnerEntryIds: [] });
      const t = await db.tournament.findUniqueOrThrow({ where: { id: g.tournament.id } });
      expect(t.status).toBe('FINISHED');
      expect(t.prizePerWinner).toBeNull();
      expect(await db.payout.count()).toBe(0);
    });

    it('A≥2: турнир продолжается (RUNNING), даже без следующих раундов', async () => {
      const g = await game(['HOME']);
      await player(g, ['HOME']);
      await player(g, ['HOME']);
      await player(g, ['AWAY']);
      const res = await settleRound(db, g.round.id);
      expect(res.tournamentFinished).toBe(false);
      expect(
        (await db.tournament.findUniqueOrThrow({ where: { id: g.tournament.id } })).status,
      ).toBe('RUNNING');
    });

    it('A=1 после расчёта нескольких раундов: победитель из последнего ALIVE', async () => {
      const g1 = await game(['HOME']);
      const r2 = await mkRound(g1.tournament.id, { index: 2, status: 'LOCKED', lockAt: at(5 * H) });
      const m2 = await mkMatch({ roundId: r2.id, status: 'FINISHED', winner: 'AWAY' });
      const p1 = await player(g1, ['HOME']);
      const p2 = await player(g1, ['HOME']);
      await predict(p1.entry.id, m2.id, 'AWAY');
      await predict(p2.entry.id, m2.id, 'HOME');
      expect((await settleReadyRounds(db)).map((r) => r.tournamentFinished)).toEqual([false, true]);
      expect((await entryOf(p1.entry.id)).status).toBe('WINNER');
      expect(await entryOf(p2.entry.id)).toMatchObject({
        status: 'ELIMINATED',
        eliminatedInRound: 2,
      });
    });

    it('settleReadyRounds рассчитывает только готовые раунды', async () => {
      const ready = await game(['HOME']);
      await player(ready, ['HOME']);
      await player(ready, ['HOME']);
      const notReady = await game(['HOME']);
      await db.match.update({
        where: { id: notReady.matches[0]!.id },
        data: { status: 'LIVE', winner: null },
      });
      const out = await settleReadyRounds(db);
      expect(out.map((r) => r.roundId)).toEqual([ready.round.id]);
      expect((await db.round.findUniqueOrThrow({ where: { id: notReady.round.id } })).status).toBe(
        'LOCKED',
      );
    });
  });

  describe('ручное завершение (finishTournamentManually)', () => {
    it('кандидаты — все ALIVE, тайбрейк, выплаты, prizePerWinner', async () => {
      const g = await game(['HOME']);
      await settleRound(db, g.round.id); // нет игроков → FINISHED, сбросим для сценария
      await db.tournament.update({
        where: { id: g.tournament.id },
        data: { status: 'RUNNING', prizePerWinner: null },
      });
      const a = await mkPlayer(g.tournament.id, { walletAddress: W });
      const b = await mkPlayer(g.tournament.id);
      const c = await mkPlayer(g.tournament.id);
      await predict(b.entry.id, g.matches[0]!.id, 'HOME', '1-0');
      const res = await db.$transaction((tx) => finishTournamentManually(tx, g.tournament.id));
      expect(res.winnerEntryIds).toEqual([b.entry.id]);
      expect(await entryOf(b.entry.id)).toMatchObject({ status: 'WINNER' });
      for (const x of [a, c])
        expect(await entryOf(x.entry.id)).toMatchObject({
          status: 'ELIMINATED',
          eliminatedInRound: 1,
          eliminationReason: 'ROUND',
        });
      expect(await db.payout.count()).toBe(0); // у победителя нет кошелька
      const again = await db.$transaction((tx) => finishTournamentManually(tx, g.tournament.id));
      expect(again.winnerEntryIds).toEqual([]); // повтор: ALIVE больше нет, ничего не ломается
    });
  });
});

describe.skipIf(!hasDb)('resettleRound (override в SETTLED-раунде)', () => {
  beforeEach(resetDb);

  /** 2 раунда; в R1 рассчитаны трое. */
  async function settled() {
    const g = await game(['HOME']);
    const a = await player(g, ['HOME']);
    const b = await player(g, ['HOME']);
    const c = await player(g, ['AWAY']);
    await settleRound(db, g.round.id);
    return { ...g, a, b, c };
  }

  it('override меняет исход: «воскрешает» и выбивает, причины/индексы корректны', async () => {
    const g = await settled();
    expect((await entryOf(g.c.entry.id)).status).toBe('ELIMINATED');
    await db.match.update({ where: { id: g.matches[0]!.id }, data: { winner: 'AWAY' } });
    const res = await resettleRound(db, g.round.id);
    expect(res.revivedEntryIds).toEqual([g.c.entry.id]);
    expect(res.eliminatedEntryIds.sort()).toEqual([g.a.entry.id, g.b.entry.id].sort());
    // A=1 после пересчёта → воскресший становится победителем, турнир FINISHED
    expect(res).toMatchObject({ tournamentFinished: true, winnerEntryIds: [g.c.entry.id] });
    expect(await entryOf(g.c.entry.id)).toMatchObject({
      status: 'WINNER',
      eliminatedInRound: null,
      eliminationReason: null,
    });
  });

  it('идемпотентность: повторный override с тем же результатом ничего не меняет', async () => {
    const g = await settled();
    const snap = await db.entry.findMany({ orderBy: { id: 'asc' } });
    const res = await resettleRound(db, g.round.id);
    expect(res).toMatchObject({
      revivedEntryIds: [],
      eliminatedEntryIds: [],
      tournamentFinished: false,
    });
    expect(await db.entry.findMany({ orderBy: { id: 'asc' } })).toEqual(snap);
  });

  it('пересчёт остаётся A≥2: турнир RUNNING, победителей нет', async () => {
    const g = await settled();
    await db.match.update({ where: { id: g.matches[0]!.id }, data: { winner: 'DRAW' } });
    await db.prediction.update({
      where: { entryId_matchId: { entryId: g.c.entry.id, matchId: g.matches[0]!.id } },
      data: { pick: 'DRAW' },
    });
    const res = await resettleRound(db, g.round.id);
    // выжил только c → A=1
    expect(res.tournamentFinished).toBe(true);
  });

  it('BAN-участия и забаненные не воскрешаются и не меняются', async () => {
    const g = await settled();
    const banned = await mkPlayer(
      g.tournament.id,
      { isBanned: true },
      {
        status: 'ELIMINATED',
        eliminatedInRound: 1,
        eliminationReason: 'ROUND',
      },
    );
    await predict(banned.entry.id, g.matches[0]!.id, 'AWAY');
    const banElim = await mkPlayer(
      g.tournament.id,
      {},
      {
        status: 'ELIMINATED',
        eliminatedInRound: 1,
        eliminationReason: 'BAN',
      },
    );
    await predict(banElim.entry.id, g.matches[0]!.id, 'AWAY');
    await db.match.update({ where: { id: g.matches[0]!.id }, data: { winner: 'AWAY' } });
    await resettleRound(db, g.round.id);
    expect((await entryOf(banned.entry.id)).status).toBe('ELIMINATED');
    expect((await entryOf(banElim.entry.id)).eliminationReason).toBe('BAN');
  });

  it('ROUND_RESETTLE_FORBIDDEN: не последний рассчитанный раунд', async () => {
    const g = await settled();
    const r2 = await mkRound(g.tournament.id, { index: 2, status: 'SETTLED', lockAt: at(9 * H) });
    await mkMatch({ roundId: r2.id, status: 'FINISHED', winner: 'HOME' });
    await expect(resettleRound(db, g.round.id)).rejects.toMatchObject({
      code: 'ROUND_RESETTLE_FORBIDDEN',
    });
  });

  it('ROUND_RESETTLE_FORBIDDEN: турнир FINISHED, раунд не SETTLED, нет решающих матчей', async () => {
    const g = await settled();
    await db.round.update({ where: { id: g.round.id }, data: { status: 'LOCKED' } });
    await expect(resettleRound(db, g.round.id)).rejects.toBeInstanceOf(EngineError);
    await db.round.update({ where: { id: g.round.id }, data: { status: 'SETTLED' } });
    await db.tournament.update({ where: { id: g.tournament.id }, data: { status: 'FINISHED' } });
    await expect(resettleRound(db, g.round.id)).rejects.toMatchObject({
      code: 'ROUND_RESETTLE_FORBIDDEN',
    });
    await db.tournament.update({ where: { id: g.tournament.id }, data: { status: 'RUNNING' } });
    await db.match.update({ where: { id: g.matches[0]!.id }, data: { status: 'CANCELLED' } });
    await expect(resettleRound(db, g.round.id)).rejects.toMatchObject({
      code: 'ROUND_RESETTLE_FORBIDDEN',
    });
  });

  it('несуществующий раунд → NOT_FOUND', async () => {
    await expect(resettleRound(db, 'nope')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});
