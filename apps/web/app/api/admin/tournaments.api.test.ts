import { beforeEach, describe, expect, it } from 'vitest';
import * as dashboard from './dashboard/route';
import * as tournaments from './tournaments/route';
import * as tournament from './tournaments/[id]/route';
import * as tStatus from './tournaments/[id]/status/route';
import * as tRounds from './tournaments/[id]/rounds/route';
import * as round from './rounds/[roundId]/route';
import * as roundMatches from './rounds/[roundId]/matches/route';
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
  mkMatch,
  mkRound,
  mkTournament,
  mkUser,
  resetDb,
  useTestDeps,
} from '@/server/testing/db';

const clock = new FakeClock(T0);
let admin: string;
const A = () => ({ user: admin });

const create = (body: unknown) => call(tournaments.POST, { method: 'POST', user: admin, body });
const status = (id: string, s: string) =>
  call(tStatus.POST, { method: 'POST', user: admin, params: { id }, body: { status: s } });
const body = {
  name: 'Spring Cup',
  sport: 'FOOTBALL',
  prizePool: '100.00',
  startAt: at(0).toISOString(),
  endAt: at(10 * 24 * H).toISOString(),
};

describe.skipIf(!hasDb)('admin: dashboard', () => {
  beforeEach(async () => {
    await resetDb();
    clock.set(T0);
    useTestDeps(clock);
    admin = (await mkAdmin()).id;
  });

  it('4 KPI по Clock.now(), сутки UTC; CANCELLED не в todaysFixtures', async () => {
    await mkUser();
    await mkTournament({ status: 'OPEN' });
    await mkTournament({ status: 'RUNNING' });
    await mkTournament({ status: 'DRAFT' });
    await mkTournament({ status: 'FINISHED' });
    // now = 2027-03-10T12:00Z; сутки [03-10 00:00, 03-11 00:00)
    await mkMatch({ startsAt: new Date('2027-03-10T00:00:00Z') }); // сегодня, pending (< now)
    await mkMatch({ startsAt: new Date('2027-03-10T11:59:59Z'), status: 'LIVE' }); // сегодня, pending
    await mkMatch({ startsAt: new Date('2027-03-10T23:59:59Z') }); // сегодня, не pending
    await mkMatch({ startsAt: new Date('2027-03-11T00:00:00Z') }); // завтра
    await mkMatch({ startsAt: new Date('2027-03-09T23:59:59Z') }); // вчера, pending
    await mkMatch({ startsAt: new Date('2027-03-10T13:00:00Z'), status: 'CANCELLED' });
    await mkMatch({ startsAt: new Date('2027-03-10T05:00:00Z'), status: 'FINISHED' }); // сегодня, не pending
    const res = await call(dashboard.GET, A());
    expect(await res.json()).toEqual({
      totalUsers: 2,
      activeTournaments: 2,
      todaysFixtures: 4,
      pendingResults: 3,
    });
    clock.set('2027-03-11T00:00:00Z'); // смена суток — по Clock, не по системному времени
    const next = (await (await call(dashboard.GET, A())).json()) as { todaysFixtures: number };
    expect(next.todaysFixtures).toBe(1);
    expect(await auditRows()).toHaveLength(0);
  });
});

describe.skipIf(!hasDb)('admin: tournaments', () => {
  beforeEach(async () => {
    await resetDb();
    clock.set(T0);
    useTestDeps(clock);
    admin = (await mkAdmin()).id;
  });

  it('POST: 201, slug из name, DRAFT, аудит TOURNAMENT_CREATE; коллизия slug → суффикс', async () => {
    const res = await create(body);
    expect(res.status).toBe(201);
    const t = (await res.json()) as Record<string, unknown>;
    expect(t).toMatchObject({
      slug: 'spring-cup',
      status: 'DRAFT',
      prizePool: '100.00',
      prizePerWinner: null,
      sport: 'FOOTBALL',
    });
    const t2 = (await (await create(body)).json()) as { slug: string };
    const t3 = (await (await create({ ...body, name: 'Spring  Cup!' })).json()) as { slug: string };
    expect(t2.slug).toBe('spring-cup-2');
    expect(t3.slug).toBe('spring-cup-3');
    const rows = await auditRows({ action: 'TOURNAMENT_CREATE' });
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({ actorId: admin, entityType: 'Tournament', entityId: t.id });
    expect(rows[0]!.createdAt).toEqual(T0);
  });

  it('POST: гонка за одно имя → разные slug, без 500', async () => {
    const res = await Promise.all(Array.from({ length: 4 }, () => create(body)));
    expect(res.map((r) => r.status)).toEqual([201, 201, 201, 201]);
    const slugs = await Promise.all(
      res.map(async (r) => ((await r.json()) as { slug: string }).slug),
    );
    expect(new Set(slugs).size).toBe(4);
  });

  it.each([
    ['пустое имя', { name: ' ' }],
    ['sport', { sport: 'TENNIS' }],
    ['prizePool 0', { prizePool: '0.00' }],
    ['prizePool формат', { prizePool: '1.234' }],
    ['endAt ≤ startAt', { endAt: at(0).toISOString() }],
    ['лишнее поле', { status: 'OPEN' }],
  ])('POST: 400 при невалидном теле (%s)', async (_n, over) => {
    await expectError(await create({ ...body, ...over }), 400, 'VALIDATION_ERROR');
    expect(await db.tournament.count()).toBe(0);
    expect(await auditRows()).toHaveLength(0);
  });

  it('GET list: пагинация limit/cursor; GET :id; 404', async () => {
    for (let i = 0; i < 3; i++) await mkTournament();
    const p1 = (await (
      await call(tournaments.GET, { user: admin, url: 'http://x/?limit=2' })
    ).json()) as {
      items: { id: string }[];
      nextCursor: string | null;
    };
    expect(p1.items).toHaveLength(2);
    const p2 = (await (
      await call(tournaments.GET, { user: admin, url: `http://x/?limit=2&cursor=${p1.nextCursor}` })
    ).json()) as { items: { id: string }[]; nextCursor: string | null };
    expect(p2.items).toHaveLength(1);
    expect(p2.nextCursor).toBeNull();
    const id = p1.items[0]!.id;
    expect(
      ((await (await call(tournament.GET, { ...A(), params: { id } })).json()) as { id: string })
        .id,
    ).toBe(id);
    await expectError(
      await call(tournament.GET, { ...A(), params: { id: 'nope' } }),
      404,
      'NOT_FOUND',
    );
    await expectError(
      await call(tournaments.GET, { user: admin, url: 'http://x/?limit=201' }),
      400,
      'VALIDATION_ERROR',
    );
  });

  describe('PATCH', () => {
    const patch = (id: string, b: unknown) =>
      call(tournament.PATCH, { method: 'PATCH', user: admin, params: { id }, body: b });

    it('меняет поля, аудит TOURNAMENT_UPDATE с changes; повтор — без записи', async () => {
      const t = await mkTournament({ status: 'DRAFT' });
      const res = await patch(t.id, { name: 'Renamed', prizePool: 250 });
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({
        name: 'Renamed',
        prizePool: '250.00',
        slug: t.slug,
      });
      const rows = await auditRows({ action: 'TOURNAMENT_UPDATE' });
      expect(rows).toHaveLength(1);
      expect(rows[0]!.meta).toEqual({
        changes: {
          name: { from: t.name, to: 'Renamed' },
          prizePool: { from: '100.00', to: '250.00' },
        },
      });
      expect((await patch(t.id, { name: 'Renamed', prizePool: '250.00' })).status).toBe(200);
      expect(await auditRows({ action: 'TOURNAMENT_UPDATE' })).toHaveLength(1);
    });

    it('sport — только в DRAFT; prizePool не меняется в FINISHED; 404; пустой/чужой патч → 400', async () => {
      const open = await mkTournament({ status: 'OPEN' });
      await expectError(
        await patch(open.id, { sport: 'BASKETBALL' }),
        409,
        'INVALID_STATUS_TRANSITION',
      );
      const fin = await mkTournament({ status: 'FINISHED' });
      await expectError(
        await patch(fin.id, { prizePool: '5.00' }),
        409,
        'INVALID_STATUS_TRANSITION',
      );
      expect((await patch(fin.id, { name: 'Ok' })).status).toBe(200);
      const draft = await mkTournament({ status: 'DRAFT' });
      expect((await patch(draft.id, { sport: 'BASKETBALL' })).status).toBe(200);
      await expectError(await patch('nope', { name: 'x' }), 404, 'NOT_FOUND');
      await expectError(await patch(draft.id, {}), 400, 'VALIDATION_ERROR');
      await expectError(await patch(draft.id, { slug: 'x' }), 400, 'VALIDATION_ERROR');
      await expectError(
        await patch(draft.id, { endAt: at(-H).toISOString() }),
        400,
        'VALIDATION_ERROR',
      );
    });

    it('смена sport в DRAFT с матчами другого спорта → 422 SPORT_MISMATCH', async () => {
      const t = await mkTournament({ status: 'DRAFT', sport: 'FOOTBALL' });
      const r = await mkRound(t.id);
      await mkMatch({ roundId: r.id, sport: 'FOOTBALL' });
      await expectError(await patch(t.id, { sport: 'BASKETBALL' }), 422, 'SPORT_MISMATCH');
    });
  });

  it('DELETE: только DRAFT (аудит TOURNAMENT_DELETE), иначе 409; 404', async () => {
    const del = (id: string) =>
      call(tournament.DELETE, { method: 'DELETE', user: admin, params: { id } });
    const open = await mkTournament({ status: 'OPEN' });
    await expectError(await del(open.id), 409, 'INVALID_STATUS_TRANSITION');
    expect(await db.tournament.count()).toBe(1);
    expect(await auditRows()).toHaveLength(0);
    const draft = await mkTournament({ status: 'DRAFT' });
    await mkRound(draft.id);
    expect((await del(draft.id)).status).toBe(200);
    expect(await db.tournament.findUnique({ where: { id: draft.id } })).toBeNull();
    expect(await db.round.count({ where: { tournamentId: draft.id } })).toBe(0);
    const rows = await auditRows({ action: 'TOURNAMENT_DELETE' });
    expect(rows).toHaveLength(1);
    expect(rows[0]!.entityId).toBe(draft.id);
    await expectError(await del(draft.id), 404, 'NOT_FOUND');
    expect(await auditRows({ action: 'TOURNAMENT_DELETE' })).toHaveLength(1);
  });

  describe('POST status', () => {
    it('DRAFT→OPEN→RUNNING с аудитом TOURNAMENT_STATUS; пропуск шага / назад / повтор → 409', async () => {
      const t = await mkTournament({ status: 'DRAFT' });
      await expectError(await status(t.id, 'RUNNING'), 409, 'INVALID_STATUS_TRANSITION');
      expect(((await (await status(t.id, 'OPEN')).json()) as { status: string }).status).toBe(
        'OPEN',
      );
      await expectError(await status(t.id, 'OPEN'), 409, 'INVALID_STATUS_TRANSITION');
      expect((await status(t.id, 'RUNNING')).status).toBe(200);
      const rows = await auditRows({ action: 'TOURNAMENT_STATUS' });
      expect(rows.map((r) => r.meta)).toEqual([
        { from: 'DRAFT', to: 'OPEN' },
        { from: 'OPEN', to: 'RUNNING' },
      ]);
      await expectError(
        await call(tStatus.POST, {
          method: 'POST',
          user: admin,
          params: { id: t.id },
          body: { status: 'DRAFT' },
        }),
        400,
        'VALIDATION_ERROR',
      );
      await expectError(await status('nope', 'OPEN'), 404, 'NOT_FOUND');
    });

    it('ручной RUNNING→FINISHED: победители = ALIVE по тайбрейку, prizePerWinner, выплаты, meta.winnerEntryIds', async () => {
      const t = await mkTournament({ status: 'RUNNING', prizePool: '100.01' });
      const w1 = await mkUser({ walletAddress: '0x' + 'a'.repeat(40) });
      const w2 = await mkUser(); // без кошелька → выплата позже
      const gone = await mkUser();
      const banned = await mkUser({ isBanned: true });
      const e1 = await mkEntry(w1.id, t.id);
      const e2 = await mkEntry(w2.id, t.id);
      await mkEntry(gone.id, t.id, 'ELIMINATED');
      await mkEntry(banned.id, t.id);
      const res = await status(t.id, 'FINISHED');
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ status: 'FINISHED', prizePerWinner: '50.00' });
      const entries = await db.entry.findMany({ where: { tournamentId: t.id, status: 'WINNER' } });
      expect(entries.map((e) => e.id).sort()).toEqual([e1.id, e2.id].sort());
      const payouts = await db.payout.findMany();
      expect(payouts).toHaveLength(1);
      expect(payouts[0]).toMatchObject({ userId: w1.id, status: 'PENDING' });
      expect(payouts[0]!.amount.toFixed(2)).toBe('50.00');
      const rows = await auditRows({ action: 'TOURNAMENT_STATUS' });
      expect(rows).toHaveLength(1);
      expect((rows[0]!.meta as { winnerEntryIds: string[] }).winnerEntryIds.sort()).toEqual(
        [e1.id, e2.id].sort(),
      );
      expect(rows[0]!.meta).toMatchObject({ from: 'RUNNING', to: 'FINISHED' });
      await expectError(await status(t.id, 'FINISHED'), 409, 'INVALID_STATUS_TRANSITION');
      expect(await db.payout.count()).toBe(1);
      expect(await auditRows({ action: 'TOURNAMENT_STATUS' })).toHaveLength(1);
    });

    it('ручное завершение при LOCKED-раунде без needsAdminDecision → 409, без изменений', async () => {
      const t = await mkTournament({ status: 'RUNNING' });
      await mkRound(t.id, { status: 'LOCKED' });
      const u = await mkUser();
      await mkEntry(u.id, t.id);
      await expectError(await status(t.id, 'FINISHED'), 409, 'INVALID_STATUS_TRANSITION');
      expect((await db.tournament.findUniqueOrThrow({ where: { id: t.id } })).status).toBe(
        'RUNNING',
      );
      expect((await db.entry.findFirstOrThrow()).status).toBe('ALIVE');
      expect(await auditRows()).toHaveLength(0);
    });

    it('LOCKED-раунд с needsAdminDecision не мешает ручному завершению', async () => {
      const t = await mkTournament({ status: 'RUNNING' });
      await mkRound(t.id, { status: 'LOCKED', needsAdminDecision: true });
      expect((await status(t.id, 'FINISHED')).status).toBe(200);
    });
  });
});

describe.skipIf(!hasDb)('admin: rounds', () => {
  beforeEach(async () => {
    await resetDb();
    clock.set(T0);
    useTestDeps(clock);
    admin = (await mkAdmin()).id;
  });

  const createRound = (id: string, b: unknown) =>
    call(tRounds.POST, { method: 'POST', user: admin, params: { id }, body: b });
  const patchRound = (roundId: string, b: unknown) =>
    call(round.PATCH, { method: 'PATCH', user: admin, params: { roundId }, body: b });
  const setMatches = (roundId: string, matchIds: string[]) =>
    call(roundMatches.PUT, { method: 'PUT', user: admin, params: { roundId }, body: { matchIds } });

  it('POST rounds: параллельное создание одного index → 201 + 409 ROUND_INDEX_TAKEN, не 500 (BE-16)', async () => {
    const t = await mkTournament({ status: 'DRAFT' });
    const body = { index: 1, lockAt: at(2 * H).toISOString() };
    const res = await Promise.all([createRound(t.id, body), createRound(t.id, body)]);
    expect(res.map((r) => r.status).sort()).toEqual([201, 409]);
    const lost = res.find((r) => r.status === 409)!;
    await expectError(lost, 409, 'ROUND_INDEX_TAKEN');
    expect(await db.round.count({ where: { tournamentId: t.id } })).toBe(1);
  });

  it('POST/GET rounds: создаёт слот, аудит ROUND_CREATE, дубль index → 409 ROUND_INDEX_TAKEN, FINISHED → 409', async () => {
    const t = await mkTournament({ status: 'DRAFT' });
    const res = await createRound(t.id, { index: 1, lockAt: at(2 * H).toISOString() });
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({
      index: 1,
      status: 'PENDING',
      needsAdminDecision: false,
      matchIds: [],
    });
    expect((await auditRows({ action: 'ROUND_CREATE' }))[0]!.meta).toEqual({
      index: 1,
      lockAt: at(2 * H).toISOString(),
    });
    await expectError(
      await createRound(t.id, { index: 1, lockAt: at(3 * H).toISOString() }),
      409,
      'ROUND_INDEX_TAKEN',
    );
    await createRound(t.id, { index: 2, lockAt: at(3 * H).toISOString() });
    const list = (await (
      await call(tRounds.GET, { user: admin, params: { id: t.id } })
    ).json()) as { items: { index: number }[] };
    expect(list.items.map((r) => r.index)).toEqual([1, 2]);
    await expectError(
      await createRound('nope', { index: 1, lockAt: at(H).toISOString() }),
      404,
      'NOT_FOUND',
    );
    await expectError(
      await createRound(t.id, { index: 0, lockAt: at(H).toISOString() }),
      400,
      'VALIDATION_ERROR',
    );
    const fin = await mkTournament({ status: 'FINISHED' });
    await expectError(
      await createRound(fin.id, { index: 1, lockAt: at(H).toISOString() }),
      409,
      'ROUND_NOT_EDITABLE',
    );
    expect(await auditRows({ action: 'ROUND_CREATE' })).toHaveLength(2);
  });

  describe('PATCH lockAt', () => {
    it('PENDING: меняет lockAt, аудит ROUND_UPDATE; повтор — без записи', async () => {
      const t = await mkTournament();
      const r = await mkRound(t.id, { lockAt: at(2 * H) });
      await mkMatch({ roundId: r.id, startsAt: at(5 * H) });
      expect((await patchRound(r.id, { lockAt: at(4 * H).toISOString() })).status).toBe(200);
      expect((await db.round.findUniqueOrThrow({ where: { id: r.id } })).lockAt).toEqual(at(4 * H));
      const rows = await auditRows({ action: 'ROUND_UPDATE' });
      expect(rows).toHaveLength(1);
      expect(rows[0]!.meta).toEqual({
        oldLockAt: at(2 * H).toISOString(),
        newLockAt: at(4 * H).toISOString(),
      });
      await patchRound(r.id, { lockAt: at(4 * H).toISOString() });
      expect(await auditRows({ action: 'ROUND_UPDATE' })).toHaveLength(1);
    });

    it('lockAt позже старта самого раннего не отменённого матча → 422; отменённые не считаются', async () => {
      const t = await mkTournament();
      const r = await mkRound(t.id, { lockAt: at(H) });
      await mkMatch({ roundId: r.id, startsAt: at(5 * H) });
      await mkMatch({ roundId: r.id, startsAt: at(2 * H), status: 'CANCELLED' });
      await expectError(
        await patchRound(r.id, { lockAt: at(5 * H + 1).toISOString() }),
        422,
        'LOCK_AFTER_KICKOFF',
      );
      expect((await patchRound(r.id, { lockAt: at(5 * H).toISOString() })).status).toBe(200);
      expect(await auditRows({ action: 'ROUND_UPDATE' })).toHaveLength(1);
    });

    it.each(['LOCKED', 'SETTLED'] as const)('%s → 409 ROUND_NOT_EDITABLE', async (st) => {
      const t = await mkTournament();
      const r = await mkRound(t.id, { status: st });
      await expectError(
        await patchRound(r.id, { lockAt: at(H).toISOString() }),
        409,
        'ROUND_NOT_EDITABLE',
      );
    });

    it('турнир FINISHED → 409; 404; невалидное тело → 400', async () => {
      const t = await mkTournament({ status: 'FINISHED' });
      const r = await mkRound(t.id);
      await expectError(
        await patchRound(r.id, { lockAt: at(H).toISOString() }),
        409,
        'ROUND_NOT_EDITABLE',
      );
      await expectError(
        await patchRound('nope', { lockAt: at(H).toISOString() }),
        404,
        'NOT_FOUND',
      );
      await expectError(await patchRound(r.id, { lockAt: 'tomorrow' }), 400, 'VALIDATION_ERROR');
      await expectError(await patchRound(r.id, { postpone: true }), 400, 'VALIDATION_ERROR');
    });
  });

  describe('PATCH postpone (SPEC §9 п.3)', () => {
    it('LOCKED + needsAdminDecision → PENDING, postponedAt = Clock.now(), флаг снят; аудит ROUND_POSTPONE', async () => {
      const t = await mkTournament({ status: 'RUNNING' });
      const r = await mkRound(t.id, { status: 'LOCKED', needsAdminDecision: true, lockAt: at(-H) });
      await mkMatch({ roundId: r.id, status: 'CANCELLED', startsAt: at(H) });
      const res = await patchRound(r.id, { postpone: true, lockAt: at(24 * H).toISOString() });
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({
        status: 'PENDING',
        needsAdminDecision: false,
        postponedAt: T0.toISOString(),
        lockAt: at(24 * H).toISOString(),
      });
      const rows = await auditRows({ action: 'ROUND_POSTPONE' });
      expect(rows).toHaveLength(1);
      expect(rows[0]!.meta).toEqual({
        fromStatus: 'LOCKED',
        oldLockAt: at(-H).toISOString(),
        newLockAt: at(24 * H).toISOString(),
      });
      // повтор того же переноса — идемпотентно, без записи
      expect(
        (await patchRound(r.id, { postpone: true, lockAt: at(24 * H).toISOString() })).status,
      ).toBe(200);
      expect(await auditRows({ action: 'ROUND_POSTPONE' })).toHaveLength(1);
    });

    it('проверки по порядку: SETTLED/FINISHED → 409; lockAt обязателен → 400; прошлое → 422 LOCK_IN_PAST; после старта → 422', async () => {
      const t = await mkTournament({ status: 'RUNNING' });
      const settled = await mkRound(t.id, { index: 1, status: 'SETTLED' });
      await expectError(
        await patchRound(settled.id, { postpone: true, lockAt: at(24 * H).toISOString() }),
        409,
        'ROUND_NOT_EDITABLE',
      );
      const r = await mkRound(t.id, { index: 2, status: 'LOCKED' });
      await mkMatch({ roundId: r.id, startsAt: at(30 * H) });
      await expectError(
        await patchRound(r.id, { postpone: true, lockAt: at(0).toISOString() }),
        422,
        'LOCK_IN_PAST',
      );
      await expectError(
        await patchRound(r.id, { postpone: true, lockAt: at(-H).toISOString() }),
        422,
        'LOCK_IN_PAST',
      );
      await expectError(
        await patchRound(r.id, { postpone: true, lockAt: at(30 * H + 1).toISOString() }),
        422,
        'LOCK_AFTER_KICKOFF',
      );
      expect(await auditRows()).toHaveLength(0);
      const fin = await mkTournament({ status: 'FINISHED' });
      const fr = await mkRound(fin.id, { status: 'LOCKED' });
      await expectError(
        await patchRound(fr.id, { postpone: true, lockAt: at(24 * H).toISOString() }),
        409,
        'ROUND_NOT_EDITABLE',
      );
    });

    it('все матчи отменены — верхней границы lockAt нет', async () => {
      const t = await mkTournament({ status: 'RUNNING' });
      const r = await mkRound(t.id, { status: 'LOCKED', needsAdminDecision: true });
      await mkMatch({ roundId: r.id, status: 'CANCELLED', startsAt: at(H) });
      expect(
        (await patchRound(r.id, { postpone: true, lockAt: at(400 * H).toISOString() })).status,
      ).toBe(200);
    });
  });

  describe('PUT matches', () => {
    it('ставит состав, исключённый матч → roundId=null (прогнозы остаются); аудит ROUND_MATCHES_SET; повтор — без записи', async () => {
      const t = await mkTournament();
      const r = await mkRound(t.id, { lockAt: at(2 * H) });
      const m1 = await mkMatch({ startsAt: at(3 * H) });
      const m2 = await mkMatch({ startsAt: at(4 * H) });
      const m3 = await mkMatch({ startsAt: at(5 * H) });
      const res = await setMatches(r.id, [m1.id, m2.id]);
      expect(res.status).toBe(200);
      expect(((await res.json()) as { matchIds: string[] }).matchIds).toEqual([m1.id, m2.id]);
      expect((await auditRows({ action: 'ROUND_MATCHES_SET' }))[0]!.meta).toEqual({
        before: [],
        after: [m1.id, m2.id].sort(),
      });

      const u = await mkUser();
      const e = await mkEntry(u.id, t.id);
      await db.prediction.create({ data: { entryId: e.id, matchId: m2.id, pick: 'HOME' } });
      await setMatches(r.id, [m1.id, m3.id]);
      expect((await db.match.findUniqueOrThrow({ where: { id: m2.id } })).roundId).toBeNull();
      expect(await db.prediction.count({ where: { matchId: m2.id } })).toBe(1);
      expect((await db.match.findUniqueOrThrow({ where: { id: m3.id } })).roundId).toBe(r.id);
      expect(await auditRows({ action: 'ROUND_MATCHES_SET' })).toHaveLength(2);
      await setMatches(r.id, [m3.id, m1.id]); // тот же набор в другом порядке
      expect(await auditRows({ action: 'ROUND_MATCHES_SET' })).toHaveLength(2);
    });

    it('размер 1–5, дубли, пустой → 400', async () => {
      const t = await mkTournament();
      const r = await mkRound(t.id);
      const ms = await Promise.all(
        Array.from({ length: 6 }, () => mkMatch({ startsAt: at(5 * H) })),
      );
      await expectError(await setMatches(r.id, []), 400, 'VALIDATION_ERROR');
      await expectError(
        await setMatches(
          r.id,
          ms.map((m) => m.id),
        ),
        400,
        'VALIDATION_ERROR',
      );
      await expectError(await setMatches(r.id, [ms[0]!.id, ms[0]!.id]), 400, 'VALIDATION_ERROR');
      expect(
        (
          await setMatches(
            r.id,
            ms.slice(0, 5).map((m) => m.id),
          )
        ).status,
      ).toBe(200);
    });

    it('инварианты: startsAt < lockAt → 422; другой sport → 422; CANCELLED/FINISHED → 422; несуществующий → 404', async () => {
      const t = await mkTournament({ sport: 'FOOTBALL' });
      const r = await mkRound(t.id, { lockAt: at(2 * H) });
      const early = await mkMatch({ startsAt: at(H) });
      const basket = await mkMatch({ sport: 'BASKETBALL', startsAt: at(5 * H) });
      const cancelled = await mkMatch({ status: 'CANCELLED', startsAt: at(5 * H) });
      const finished = await mkMatch({ status: 'FINISHED', startsAt: at(5 * H) });
      await expectError(await setMatches(r.id, [early.id]), 422, 'LOCK_AFTER_KICKOFF');
      await expectError(await setMatches(r.id, [basket.id]), 422, 'SPORT_MISMATCH');
      await expectError(await setMatches(r.id, [cancelled.id]), 422, 'MATCH_NOT_PREDICTABLE');
      await expectError(await setMatches(r.id, [finished.id]), 422, 'MATCH_NOT_PREDICTABLE');
      await expectError(await setMatches(r.id, ['nope']), 404, 'NOT_FOUND');
      expect(await db.match.count({ where: { roundId: r.id } })).toBe(0);
      expect(await auditRows()).toHaveLength(0);
    });

    it('матч из другого раунда не перехватывается (400); LOCKED/SETTLED/FINISHED-турнир → 409', async () => {
      const t = await mkTournament();
      const other = await mkRound(t.id, { index: 1 });
      const r = await mkRound(t.id, { index: 2 });
      const taken = await mkMatch({ roundId: other.id, startsAt: at(5 * H) });
      await expectError(await setMatches(r.id, [taken.id]), 409, 'MATCH_IN_OTHER_ROUND');
      const free = await mkMatch({ startsAt: at(5 * H) });
      const locked = await mkRound(t.id, { index: 3, status: 'LOCKED' });
      await expectError(await setMatches(locked.id, [free.id]), 409, 'ROUND_NOT_EDITABLE');
      const fin = await mkTournament({ status: 'FINISHED' });
      const fr = await mkRound(fin.id);
      await expectError(await setMatches(fr.id, [free.id]), 409, 'ROUND_NOT_EDITABLE');
      await expectError(await setMatches('nope', [free.id]), 404, 'NOT_FOUND');
    });

    it('состав можно менять после переноса (раунд снова PENDING)', async () => {
      const t = await mkTournament({ status: 'RUNNING' });
      const r = await mkRound(t.id, { status: 'LOCKED', needsAdminDecision: true, lockAt: at(-H) });
      await patchRound(r.id, { postpone: true, lockAt: at(24 * H).toISOString() });
      const m = await mkMatch({ startsAt: at(30 * H) });
      expect((await setMatches(r.id, [m.id])).status).toBe(200);
    });
  });
});
