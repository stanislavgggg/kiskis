import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { lockDueRounds } from './lock';
import {
  at,
  db,
  FakeClock,
  hasDb,
  H,
  mkMatch,
  mkRound,
  mkTournament,
  resetDb,
  T0,
} from './testing/db';

const clock = new FakeClock(T0);
const statusOf = async (id: string) => db.round.findUniqueOrThrow({ where: { id } });

describe.skipIf(!hasDb)('lockDueRounds (Clock)', () => {
  beforeEach(async () => {
    await resetDb();
    clock.set(T0);
  });
  afterAll(() => db.$disconnect());

  async function setup(over: Parameters<typeof mkTournament>[0] = { status: 'OPEN' }) {
    const t = await mkTournament(over);
    const round = await mkRound(t.id, { lockAt: at(2 * H) });
    await mkMatch({ roundId: round.id, startsAt: at(3 * H) });
    return { t, round };
  }

  it('lockAt − 1 с: не закрывается; lockAt: закрывается; lockAt + 1 с: закрыт', async () => {
    const { round } = await setup();
    clock.set(at(2 * H - 1000));
    expect(await lockDueRounds(db, clock)).toEqual([]);
    expect((await statusOf(round.id)).status).toBe('PENDING');

    clock.set(at(2 * H));
    const res = await lockDueRounds(db, clock);
    expect(res).toHaveLength(1);
    expect((await statusOf(round.id)).status).toBe('LOCKED');
  });

  it('lockAt + 1 с тоже закрывает (раунд пропущен тиком)', async () => {
    const { round } = await setup();
    clock.set(at(2 * H + 1000));
    await lockDueRounds(db, clock);
    expect((await statusOf(round.id)).status).toBe('LOCKED');
  });

  it('идемпотентно: повторный вызов ничего не меняет', async () => {
    const { round } = await setup();
    clock.set(at(3 * H));
    await lockDueRounds(db, clock);
    expect(await lockDueRounds(db, clock)).toEqual([]);
    expect((await statusOf(round.id)).status).toBe('LOCKED');
  });

  it('OPEN-турнир → RUNNING при закрытии приёма', async () => {
    const { t } = await setup({ status: 'OPEN' });
    clock.set(at(2 * H));
    const res = await lockDueRounds(db, clock);
    expect(res[0]).toMatchObject({ tournamentStarted: true });
    expect((await db.tournament.findUniqueOrThrow({ where: { id: t.id } })).status).toBe('RUNNING');
  });

  it('RUNNING-турнир остаётся RUNNING', async () => {
    const { t } = await setup({ status: 'RUNNING' });
    clock.set(at(2 * H));
    expect((await lockDueRounds(db, clock))[0]).toMatchObject({ tournamentStarted: false });
    expect((await db.tournament.findUniqueOrThrow({ where: { id: t.id } })).status).toBe('RUNNING');
  });

  it('DRAFT и FINISHED не обрабатываются', async () => {
    for (const status of ['DRAFT', 'FINISHED'] as const) {
      await resetDb();
      const { round } = await setup({ status });
      clock.set(at(3 * H));
      expect(await lockDueRounds(db, clock)).toEqual([]);
      expect((await statusOf(round.id)).status).toBe('PENDING');
    }
  });

  it('все матчи CANCELLED → LOCKED + needsAdminDecision', async () => {
    const t = await mkTournament({ status: 'RUNNING' });
    const round = await mkRound(t.id, { lockAt: at(H) });
    await mkMatch({ roundId: round.id, status: 'CANCELLED' });
    await mkMatch({ roundId: round.id, status: 'CANCELLED' });
    clock.set(at(H));
    expect((await lockDueRounds(db, clock))[0]).toMatchObject({ needsAdminDecision: true });
    expect(await statusOf(round.id)).toMatchObject({ status: 'LOCKED', needsAdminDecision: true });
  });

  it('раунд с needsAdminDecision (перенос матча раньше lockAt) не закрывается', async () => {
    const { round } = await setup();
    await db.round.update({ where: { id: round.id }, data: { needsAdminDecision: true } });
    clock.set(at(5 * H));
    expect(await lockDueRounds(db, clock)).toEqual([]);
    expect((await statusOf(round.id)).status).toBe('PENDING');
  });

  it('перенесённый раунд (новый lockAt в будущем) ждёт нового lockAt', async () => {
    const { round } = await setup();
    await db.round.update({
      where: { id: round.id },
      data: { lockAt: at(10 * H), postponedAt: T0 },
    });
    clock.set(at(5 * H));
    expect(await lockDueRounds(db, clock)).toEqual([]);
    clock.set(at(10 * H));
    expect(await lockDueRounds(db, clock)).toHaveLength(1);
  });
});
