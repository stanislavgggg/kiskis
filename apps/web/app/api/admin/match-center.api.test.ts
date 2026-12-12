/** GGG-121: Match Center — список, дни, очередь, карточка, перенос, resync, массовые действия, раунды (BE-35…BE-43). */
import { beforeEach, describe, expect, it } from 'vitest';
import { DbQuotaGate, FakeSportsProvider, type FakeProviderStore } from '@kiskis/engine';
import * as matches from './matches/route';
import * as days from './matches/days/route';
import * as attention from './matches/attention/summary/route';
import * as bulk from './matches/bulk/route';
import * as card from './matches/[id]/route';
import * as reschedule from './matches/[id]/reschedule/route';
import * as resync from './matches/[id]/resync/route';
import * as cancel from './matches/[id]/cancel/route';
import * as override from './matches/[id]/override/route';
import * as compSync from './competitions/[id]/sync/route';
import * as roundAdd from './rounds/[roundId]/matches/add/route';
import * as roundMatches from './rounds/[roundId]/matches/route';
import * as tRounds from './tournaments/[id]/rounds/route';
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
const DAY = 24 * H;
const cfg = { budget: 100, reserve: 20 };

class MemStore implements FakeProviderStore {
  h: Record<string, Record<string, string>> = {};
  async hget(k: string, f: string) {
    return this.h[k]?.[f] ?? null;
  }
  async hset(k: string, f: string, v: string) {
    (this.h[k] ??= {})[f] = v;
  }
  async hgetall(k: string) {
    return { ...(this.h[k] ?? {}) };
  }
  async del(k: string) {
    delete this.h[k];
  }
}

let admin: string;
let provider: FakeSportsProvider;

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const GET = (h: Parameters<typeof call>[0], url: string, params?: Record<string, string>) =>
  call(h, { url: `http://x${url}`, user: admin, params });
const POST = (h: Parameters<typeof call>[0], body?: unknown, params?: Record<string, string>) =>
  call(h, { method: 'POST', user: admin, body, params });
const jsonOf = async (r: Response): Promise<Json> => (await r.json()) as Json;
const list = async (qs = '') => {
  const r = await GET(matches.GET, `/api/admin/matches${qs}`);
  expect(r.status, qs).toBe(200);
  return jsonOf(r);
};
const ids = async (qs: string) => (await list(qs)).items.map((m: Json) => m.id as string);

const mkComp = (over: Record<string, unknown> = {}) =>
  db.competition.create({
    data: {
      provider: 'fake',
      externalId: 'fake-epl',
      sport: 'FOOTBALL',
      type: 'LEAGUE',
      name: 'Seed Premier',
      country: 'England',
      currentSeason: '2026',
      isTracked: true,
      ...over,
    },
  });
const mkApi = (externalId: string, over: Record<string, unknown> = {}) =>
  mkMatch({ source: 'API', provider: 'fake', externalId, ...over });
const setFix = (id: string, over: Partial<Parameters<FakeSportsProvider['setFixture']>[1]> = {}) =>
  provider.setFixture(id, {
    sport: 'FOOTBALL',
    league: 'League',
    home: 'H',
    away: 'A',
    startsAt: at(DAY).toISOString(),
    status: 'SCHEDULED',
    ...over,
  });

beforeEach(async () => {
  await resetDb();
  clock.set(T0);
  provider = new FakeSportsProvider(
    'preview',
    new MemStore(),
    undefined,
    new DbQuotaGate(db, clock, cfg),
  );
  const deps = useTestDeps(clock, provider);
  deps.quotaConfig = cfg;
  admin = (await mkAdmin()).id;
});

describe.skipIf(!hasDb)('список матчей: фильтры, вид по дням, пагинация (BE-37)', () => {
  it('period / date / competitionId / stage / team / q / assignment / status / sort', async () => {
    const epl = await mkComp();
    const ucl = await mkComp({ externalId: 'fake-ucl', name: 'Seed Champions Cup', type: 'CUP' });
    const { round } = await mkGame({ matches: 0 });
    const past = await mkMatch({
      competitionId: epl.id,
      stage: 'Regular Season - 1',
      startsAt: at(-2 * DAY),
      status: 'FINISHED',
      winner: 'HOME',
    });
    const yesterdayLate = await mkMatch({ startsAt: new Date('2027-03-09T23:59:59Z') });
    const todayStart = await mkMatch({ startsAt: new Date('2027-03-10T00:00:00Z') });
    const todayRound = await mkMatch({
      competitionId: ucl.id,
      stage: 'Quarter-finals',
      home: 'Alpha FC',
      startsAt: at(3 * H),
      roundId: round.id,
    });
    const tomorrow = await mkMatch({
      startsAt: new Date('2027-03-11T00:00:00Z'),
      league: 'Friendly Cup',
      status: 'CANCELLED',
    });
    const future = await mkMatch({ startsAt: at(5 * DAY) });
    const all = [past, yesterdayLate, todayStart, todayRound, tomorrow, future].map((m) => m.id);

    expect((await ids('')).sort()).toEqual([...all].sort());
    // period делит матчи по UTC-суткам Clock без пересечений
    const p = await ids('?period=past');
    const t = await ids('?period=today');
    const f = await ids('?period=future');
    expect(p.sort()).toEqual([past.id, yesterdayLate.id].sort());
    expect(t.sort()).toEqual([todayStart.id, todayRound.id].sort());
    expect(f.sort()).toEqual([tomorrow.id, future.id].sort());
    expect(p.length + t.length + f.length).toBe(all.length);
    expect(await ids('?date=2027-03-10&sort=asc')).toEqual([todayStart.id, todayRound.id]);
    expect(await ids(`?competitionId=${ucl.id}`)).toEqual([todayRound.id]);
    expect((await ids('?competitionId=none')).sort()).toEqual(
      [yesterdayLate.id, todayStart.id, tomorrow.id, future.id].sort(),
    );
    expect(await ids('?stage=Quarter-finals')).toEqual([todayRound.id]);
    expect(await ids('?stage=quarter')).toEqual([]); // точное совпадение
    expect(await ids('?team=ALPHA')).toEqual([todayRound.id]);
    expect(await ids('?q=champions')).toEqual([todayRound.id]);
    expect(await ids('?q=friendly')).toEqual([tomorrow.id]);
    expect(await ids('?q=Regular')).toEqual([past.id]);
    const inRound = await ids('?assignment=inRound');
    const free = await ids('?assignment=free');
    expect(inRound).toEqual([todayRound.id]);
    expect(free.length + inRound.length).toBe(all.length);
    expect(await ids('?status=FINISHED')).toEqual([past.id]);
    expect(await ids('?period=future&status=CANCELLED')).toEqual([tomorrow.id]); // И
    // сортировка: today/future — asc по умолчанию, иначе — desc; явный sort
    expect(await ids('?period=future')).toEqual([tomorrow.id, future.id]);
    expect(await ids('?period=future&sort=desc')).toEqual([future.id, tomorrow.id]);
    const dflt = await ids('');
    expect(dflt[0]).toBe(future.id); // как до GGG-117: startsAt ↓
    expect(dflt.at(-1)).toBe(past.id);
    // 400
    for (const qs of [
      '?date=2027-03-10&period=past',
      '?period=soon',
      '?sort=up',
      '?assignment=x',
      '?date=10-03-2027',
    ])
      expect((await GET(matches.GET, `/api/admin/matches${qs}`)).status, qs).toBe(400);
  });

  it('прежние фильтры (unassigned, roundId) совместимы; пагинация без дублей и пропусков', async () => {
    const { round } = await mkGame({ matches: 2 });
    for (let i = 0; i < 5; i++) await mkMatch({ startsAt: at(i * H) });
    expect((await ids(`?roundId=${round.id}`)).length).toBe(2);
    expect((await ids('?unassigned=true')).length).toBe(5);
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const page: Json = await list(`?limit=3${cursor ? `&cursor=${cursor}` : ''}`);
      seen.push(...page.items.map((m: Json) => m.id));
      cursor = page.nextCursor;
    } while (cursor);
    expect(seen).toHaveLength(7);
    expect(new Set(seen).size).toBe(7);
    expect(seen).toEqual(await ids('?limit=200'));
  });

  it('элемент: competition, round (tournamentName), predictionsCount, attentionReasons; без PII игроков', async () => {
    const epl = await mkComp();
    const {
      tournament,
      round,
      matches: [m],
    } = await mkGame({ matches: 1 });
    await db.match.update({
      where: { id: m!.id },
      data: { competitionId: epl.id, season: '2026', stage: 'S', venue: 'V' },
    });
    const u = await mkUser({ email: 'secret-player@example.test', displayName: 'SecretNick' });
    const e = await mkEntry(u.id, tournament.id);
    await db.prediction.create({ data: { entryId: e.id, matchId: m!.id, pick: 'HOME' } });
    const [item] = (await list()).items as Json[];
    expect(item).toMatchObject({
      competition: { id: epl.id, name: 'Seed Premier', type: 'LEAGUE', logoUrl: null },
      season: '2026',
      stage: 'S',
      venue: 'V',
      originalStartsAt: null,
      predictionsCount: 1,
      attentionReasons: [],
      round: {
        id: round.id,
        index: 1,
        status: 'PENDING',
        tournamentId: tournament.id,
        tournamentName: tournament.name,
        tournamentStatus: 'OPEN',
      },
    });
    const text = JSON.stringify(await list());
    expect(text).not.toContain('secret-player');
    expect(text).not.toContain('SecretNick');
  });

  it('вид по дням: только дни с матчами, счётчики, фильтры, диапазон ≤ 62 дней', async () => {
    const epl = await mkComp();
    const { round } = await mkGame({ matches: 0 });
    await mkMatch({ startsAt: new Date('2027-03-12T10:00:00Z'), competitionId: epl.id });
    await mkMatch({ startsAt: new Date('2027-03-12T23:59:59Z'), status: 'CANCELLED' });
    await mkMatch({ startsAt: new Date('2027-03-12T12:00:00Z'), roundId: round.id });
    await mkMatch({ startsAt: new Date('2027-03-14T00:00:00Z') });
    await mkMatch({ startsAt: new Date('2027-05-30T00:00:00Z') }); // вне диапазона
    const r = await jsonOf(
      await GET(days.GET, '/api/admin/matches/days?from=2027-03-01&to=2027-04-30'),
    );
    expect(r.items).toEqual([
      {
        date: '2027-03-12',
        total: 3,
        byStatus: { SCHEDULED: 2, LIVE: 0, FINISHED: 0, CANCELLED: 1 },
        inRound: 1,
        attention: 0,
      },
      {
        date: '2027-03-14',
        total: 1,
        byStatus: { SCHEDULED: 1, LIVE: 0, FINISHED: 0, CANCELLED: 0 },
        inRound: 0,
        attention: 0,
      },
    ]);
    // total дня = числу матчей ?date=
    expect((await list('?date=2027-03-12')).items).toHaveLength(3);
    const filtered = await jsonOf(
      await GET(
        days.GET,
        `/api/admin/matches/days?from=2027-03-01&to=2027-04-30&competitionId=${epl.id}`,
      ),
    );
    expect(filtered.items).toHaveLength(1);
    expect(filtered.items[0].total).toBe(1);
    expect(
      (await GET(days.GET, '/api/admin/matches/days?from=2027-03-01&to=2027-05-02')).status,
    ).toBe(400);
    expect(
      (await GET(days.GET, '/api/admin/matches/days?from=2027-03-05&to=2027-03-04')).status,
    ).toBe(400);
    expect((await GET(days.GET, '/api/admin/matches/days?from=2027-03-01')).status).toBe(400);
  });
});

describe.skipIf(!hasDb)('очередь «Требует внимания» (BE-42)', () => {
  const summary = async () =>
    jsonOf(await GET(attention.GET, '/api/admin/matches/attention/summary'));
  const reasonsOf = async (id: string) =>
    ((await list('?attention=true')).items as Json[]).find((m) => m.id === id)?.attentionReasons;

  it('RESULT_OVERDUE: порог 180 мин по Clock; сдвиг времени добавляет матчи', async () => {
    const m179 = await mkMatch({ startsAt: at(-179 * 60_000) });
    const m180 = await mkMatch({ startsAt: at(-180 * 60_000), status: 'LIVE' });
    const done = await mkMatch({ startsAt: at(-10 * H), status: 'FINISHED', winner: 'HOME' });
    expect(await ids('?attention=true')).toEqual([m180.id]);
    expect((await summary()).byReason.RESULT_OVERDUE).toBe(1);
    clock.set(at(H));
    expect((await ids('?attention=true')).sort()).toEqual([m179.id, m180.id].sort());
    expect(await ids('?attention=true')).not.toContain(done.id);
    expect((await summary()).total).toBe(2);
  });

  it('PROVIDER_POSTPONED, PROVIDER_MISMATCH, CANCELLED_IN_ACTIVE_ROUND, ROUND_NEEDS_DECISION; total — матч один раз', async () => {
    const {
      round,
      matches: [a, b],
    } = await mkGame({ matches: 2 });
    const postponed = await mkMatch({ providerStatus: 'POSTPONED', startsAt: at(DAY) });
    const mismatch = await mkMatch({
      source: 'API',
      provider: 'fake',
      externalId: 'mm',
      startsAt: at(-5 * H),
      status: 'FINISHED',
      winner: 'AWAY',
      homeScore: 0,
      awayScore: 1,
      overriddenBy: admin,
      overriddenAt: T0,
      providerStatus: 'FINISHED',
      providerWinner: 'HOME',
      providerHomeScore: 2,
      providerAwayScore: 0,
    });
    const aligned = await mkMatch({
      startsAt: at(-5 * H),
      status: 'FINISHED',
      winner: 'HOME',
      homeScore: 2,
      awayScore: 0,
      providerStatus: 'FINISHED',
      providerWinner: 'HOME',
      providerHomeScore: 2,
      providerAwayScore: 0,
    });
    await db.match.update({ where: { id: a!.id }, data: { status: 'CANCELLED' } });
    expect(await reasonsOf(a!.id)).toEqual(['CANCELLED_IN_ACTIVE_ROUND']);
    await db.match.update({ where: { id: b!.id }, data: { status: 'CANCELLED' } });
    await db.round.update({ where: { id: round.id }, data: { needsAdminDecision: true } });
    expect(await reasonsOf(a!.id)).toEqual(['CANCELLED_IN_ACTIVE_ROUND', 'ROUND_NEEDS_DECISION']);
    expect(await reasonsOf(postponed.id)).toEqual(['PROVIDER_POSTPONED']);
    expect(await reasonsOf(mismatch.id)).toEqual(['PROVIDER_MISMATCH']);
    expect(await ids('?attention=true')).not.toContain(aligned.id);
    const s = await summary();
    expect(s.byReason).toEqual({
      RESULT_OVERDUE: 0,
      PROVIDER_POSTPONED: 1,
      PROVIDER_MISMATCH: 1,
      CANCELLED_IN_ACTIVE_ROUND: 2,
      ROUND_NEEDS_DECISION: 2,
    });
    expect(s.total).toBe((await list('?attention=true')).items.length);
    expect(s.total).toBe(4);
    // дни: attention считается по дню
    const d = await jsonOf(
      await GET(days.GET, '/api/admin/matches/days?from=2027-03-10&to=2027-03-12'),
    );
    expect(d.items.reduce((n: number, x: Json) => n + x.attention, 0)).toBeGreaterThanOrEqual(1);
  });

  it('SETTLED-раунд и FINISHED-турнир: отмена не в очереди; override снимает RESULT_OVERDUE; очередь по возрастанию startsAt', async () => {
    const {
      tournament,
      round,
      matches: [a],
    } = await mkGame({
      matches: 1,
      round: { status: 'SETTLED' },
      tournament: { status: 'FINISHED' },
    });
    await db.match.update({ where: { id: a!.id }, data: { status: 'CANCELLED' } });
    expect(await ids('?attention=true')).toEqual([]);
    void tournament;
    void round;
    const late = await mkMatch({ startsAt: at(-6 * H) });
    const later = await mkMatch({ startsAt: at(-4 * H) });
    expect(await ids('?attention=true')).toEqual([late.id, later.id]);
    await POST(override.POST, { status: 'FINISHED', winner: 'HOME' }, { id: late.id });
    expect(await ids('?attention=true')).toEqual([later.id]);
  });

  it('PROVIDER_POSTPONED через синк: перенос в пределах 48 ч (BE-42 шаги)', async () => {
    const epl = await mkComp();
    const m = await mkApi('fake-1', { startsAt: at(DAY), competitionId: epl.id });
    await setFix('fake-1', {
      status: 'POSTPONED',
      startsAt: at(DAY + 47 * H).toISOString(),
      competitionExternalId: 'fake-epl',
      season: '2026',
    });
    const r = await jsonOf(await POST(resync.POST, {}, { id: m.id }));
    expect(r.outcome).toBe('updated');
    expect(r.match.attentionReasons).toEqual(['PROVIDER_POSTPONED']);
    expect(r.match.originalStartsAt).toBe(at(DAY).toISOString());
    expect(r.match.startsAt).toBe(at(DAY + 47 * H).toISOString());
  });
});

describe.skipIf(!hasDb)('карточка матча (BE-38, BE-35)', () => {
  it('использование, распределение прогнозов (учитываемые/excluded), история ADMIN+SYNC, без PII', async () => {
    const epl = await mkComp();
    const {
      tournament,
      round,
      matches: [m],
    } = await mkGame({ matches: 2 });
    const other = await mkTournament({ slug: 'other', status: 'OPEN' });
    const users = await Promise.all(
      [1, 2, 3, 4].map((i) => mkUser({ email: `pl${i}@example.test`, displayName: `Nick${i}` })),
    );
    const entries = await Promise.all(users.slice(0, 3).map((u) => mkEntry(u.id, tournament.id)));
    const foreign = await mkEntry(users[3]!.id, other.id);
    await db.prediction.createMany({
      data: [
        { entryId: entries[0]!.id, matchId: m!.id, pick: 'HOME', skillScore: '2-0' },
        { entryId: entries[1]!.id, matchId: m!.id, pick: 'HOME' },
        { entryId: entries[2]!.id, matchId: m!.id, pick: 'AWAY' },
        { entryId: foreign.id, matchId: m!.id, pick: 'DRAW' },
      ],
    });
    await db.match.update({ where: { id: m!.id }, data: { competitionId: epl.id } });
    await POST(reschedule.POST, { startsAt: at(5 * H).toISOString() }, { id: m!.id });
    await POST(cancel.POST, undefined, { id: m!.id });
    const r = await GET(card.GET, `/api/admin/matches/${m!.id}`, { id: m!.id });
    const c = await jsonOf(r);
    expect(r.status).toBe(200);
    expect(c.match.id).toBe(m!.id);
    expect(c.usage).toEqual({
      round: {
        id: round.id,
        index: 1,
        status: 'PENDING',
        lockAt: round.lockAt.toISOString(),
        needsAdminDecision: false,
      },
      tournament: { id: tournament.id, name: tournament.name, status: 'OPEN', sport: 'FOOTBALL' },
    });
    expect(c.predictions).toEqual({
      total: 3,
      HOME: 2,
      DRAW: 0,
      AWAY: 1,
      withSkillScore: 1,
      excluded: 1,
    });
    expect(c.providerSnapshot).toBeNull();
    expect(c.history.map((h: Json) => [h.source, h.action])).toEqual([
      ['ADMIN', 'MATCH_CANCEL'],
      ['ADMIN', 'MATCH_RESCHEDULE'],
    ]);
    expect(c.history[0].actor).toMatchObject({ id: admin });
    const text = JSON.stringify(c);
    for (const bad of ['pl1@', 'Nick1', 'Nick4', users[0]!.id]) expect(text).not.toContain(bad);
    await expectError(
      await GET(card.GET, '/api/admin/matches/nope', { id: 'nope' }),
      404,
      'NOT_FOUND',
    );
  });

  it('без раунда — прогнозы нулевые; синк-матч: providerSnapshot и запись SYNC CREATED', async () => {
    const epl = await mkComp();
    await setFix('fake-epl-2', {
      status: 'FINISHED',
      winner: 'HOME',
      homeScore: 2,
      awayScore: 1,
      startsAt: at(-3 * DAY).toISOString(),
      competitionExternalId: 'fake-epl',
      season: '2026',
      stage: 'Regular Season - 27',
    });
    const sync = compSync.POST;
    await POST(sync, undefined, { id: epl.id });
    const m = await db.match.findFirstOrThrow({ where: { externalId: 'fake-epl-2' } });
    const c = await jsonOf(await GET(card.GET, `/api/admin/matches/${m.id}`, { id: m.id }));
    expect(c.usage).toEqual({ round: null, tournament: null });
    expect(c.predictions).toEqual({
      total: 0,
      HOME: 0,
      DRAW: 0,
      AWAY: 0,
      withSkillScore: 0,
      excluded: 0,
    });
    expect(c.providerSnapshot).toMatchObject({
      status: 'FINISHED',
      winner: 'HOME',
      homeScore: 2,
      awayScore: 1,
      syncedAt: T0.toISOString(),
    });
    expect(c.history).toHaveLength(1);
    expect(c.history[0]).toMatchObject({
      source: 'SYNC',
      kind: 'CREATED',
      trigger: 'COMPETITION_SYNC',
    });
    expect(c.history[0].changes.stage).toEqual({ from: null, to: 'Regular Season - 27' });
  });

  it('расхождение с провайдером при override: PROVIDER_MISMATCH, MatchSyncLog не растёт (BE-35)', async () => {
    const epl = await mkComp();
    await setFix('fake-ucl-1', {
      startsAt: at(5 * DAY).toISOString(),
      competitionExternalId: 'fake-epl',
      season: '2026',
    });
    const sync = compSync.POST;
    await POST(sync, undefined, { id: epl.id });
    const m = await db.match.findFirstOrThrow({ where: { externalId: 'fake-ucl-1' } });
    await POST(
      override.POST,
      { status: 'FINISHED', winner: 'AWAY', homeScore: 0, awayScore: 1 },
      { id: m.id },
    );
    const logsBefore = await db.matchSyncLog.count();
    await setFix('fake-ucl-1', {
      status: 'FINISHED',
      winner: 'HOME',
      homeScore: 2,
      awayScore: 0,
      startsAt: at(5 * DAY).toISOString(),
      competitionExternalId: 'fake-epl',
      season: '2026',
    });
    const { runSyncIteration } = await import('@kiskis/engine');
    const res = await runSyncIteration(db, provider, clock, { trigger: 'SIMULATOR' });
    // синк живых матчей опрашивает и матчи с override: игровые поля не меняет, снимок обновляет
    expect(res.skippedOverridden).toBeGreaterThanOrEqual(1);
    const c = await jsonOf(await GET(card.GET, `/api/admin/matches/${m.id}`, { id: m.id }));
    expect(c.providerSnapshot).toMatchObject({
      status: 'FINISHED',
      winner: 'HOME',
      homeScore: 2,
      awayScore: 0,
    });
    expect(c.match).toMatchObject({
      status: 'FINISHED',
      winner: 'AWAY',
      homeScore: 0,
      awayScore: 1,
    });
    expect(c.match.attentionReasons).toEqual(['PROVIDER_MISMATCH']);
    expect(
      (await jsonOf(await GET(attention.GET, '/api/admin/matches/attention/summary'))).byReason
        .PROVIDER_MISMATCH,
    ).toBe(1);
    expect(await db.matchSyncLog.count()).toBe(logsBefore);
    expect((await db.match.findUniqueOrThrow({ where: { id: m.id } })).overriddenAt).not.toBeNull();
  });
});

describe.skipIf(!hasDb)('перенос времени (BE-39)', () => {
  const resched = (id: string, startsAt: Date) =>
    POST(reschedule.POST, { startsAt: startsAt.toISOString() }, { id });

  it('MANUAL: originalStartsAt ставится один раз, повтор того же времени — без записи, override не ставится', async () => {
    const m = await mkMatch({ startsAt: at(-H) });
    const r1 = await jsonOf(await resched(m.id, at(2 * H)));
    expect(r1).toMatchObject({
      startsAt: at(2 * H).toISOString(),
      originalStartsAt: at(-H).toISOString(),
      overriddenAt: null,
    });
    await resched(m.id, at(3 * H));
    const r3 = await jsonOf(await resched(m.id, at(3 * H)));
    expect(r3.originalStartsAt).toBe(at(-H).toISOString());
    const rows = await auditRows({ action: 'MATCH_RESCHEDULE' });
    expect(rows).toHaveLength(2);
    expect(rows[0]!.meta).toMatchObject({
      oldStartsAt: at(-H).toISOString(),
      newStartsAt: at(2 * H).toISOString(),
      overridden: false,
    });
  });

  it('API-матч: override, синк время не возвращает', async () => {
    const m = await mkApi('fake-1', { startsAt: at(DAY) });
    await setFix('fake-1', { startsAt: at(DAY).toISOString() });
    const r = await jsonOf(await resched(m.id, at(2 * DAY)));
    expect(r.overriddenBy).toBe(admin);
    expect((await auditRows({ action: 'MATCH_RESCHEDULE' }))[0]!.meta).toMatchObject({
      overridden: true,
    });
    const { runSyncIteration } = await import('@kiskis/engine');
    await runSyncIteration(db, provider, clock, { trigger: 'SIMULATOR' });
    expect((await db.match.findUniqueOrThrow({ where: { id: m.id } })).startsAt.toISOString()).toBe(
      at(2 * DAY).toISOString(),
    );
  });

  it('раунд: startsAt < lockAt → 422; допустимое время → 200; статус не SCHEDULED → 409 до проверки раунда', async () => {
    const {
      round,
      matches: [m],
    } = await mkGame({ matches: 1, round: { lockAt: at(2 * H) } });
    await db.match.update({ where: { id: m!.id }, data: { startsAt: at(3 * H) } });
    await expectError(await resched(m!.id, at(H)), 422, 'LOCK_AFTER_KICKOFF');
    expect((await resched(m!.id, at(5 * H))).status).toBe(200);
    expect(await auditRows({ action: 'MATCH_RESCHEDULE' })).toHaveLength(1);
    const live = await mkMatch({ status: 'LIVE' });
    await expectError(await resched(live.id, at(H)), 409, 'MATCH_NOT_RESCHEDULABLE');
    const done = await mkMatch({ status: 'FINISHED', winner: 'HOME', roundId: round.id });
    await expectError(await resched(done.id, at(H)), 409, 'MATCH_NOT_RESCHEDULABLE');
    await expectError(await resched('nope', at(H)), 404, 'NOT_FOUND');
    expect((await POST(reschedule.POST, { startsAt: 'bad' }, { id: m!.id })).status).toBe(400);
  });

  it('SCHEDULED-матч в SETTLED-раунде или FINISHED-турнире → 409 ROUND_NOT_EDITABLE, не изменён', async () => {
    const a = await mkGame({ matches: 1, round: { status: 'SETTLED' } });
    const b = await mkGame({ matches: 1, tournament: { status: 'FINISHED' }, round: { index: 1 } });
    for (const m of [a.matches[0]!, b.matches[0]!]) {
      await expectError(await resched(m.id, at(10 * H)), 409, 'ROUND_NOT_EDITABLE');
      expect(
        (await db.match.findUniqueOrThrow({ where: { id: m.id } })).startsAt.toISOString(),
      ).toBe(m.startsAt.toISOString());
    }
    expect(await auditRows()).toHaveLength(0);
  });
});

describe.skipIf(!hasDb)('resync с провайдера (BE-40)', () => {
  const rs = (id: string, body?: unknown) => POST(resync.POST, body, { id });

  it('updated → одна запись MATCH_RESYNC + SYNC UPDATED; повтор unchanged без записей; MANUAL → 422', async () => {
    const m = await mkApi('fake-1', { startsAt: at(DAY), league: 'League', home: 'H', away: 'A' });
    await setFix('fake-1', { status: 'LIVE' });
    const r1 = await jsonOf(await rs(m.id));
    expect(r1).toMatchObject({ outcome: 'updated', releasedOverride: false });
    expect(r1.match.status).toBe('LIVE');
    const rows = await auditRows({ action: 'MATCH_RESYNC' });
    expect(rows).toHaveLength(1);
    expect((rows[0]!.meta as Json).changes.status).toEqual({ from: 'SCHEDULED', to: 'LIVE' });
    const log = await db.matchSyncLog.findFirstOrThrow({ where: { matchId: m.id } });
    expect(log).toMatchObject({ kind: 'UPDATED', trigger: 'MATCH_RESYNC' });
    expect(await jsonOf(await rs(m.id))).toMatchObject({ outcome: 'unchanged' });
    expect(await auditRows({ action: 'MATCH_RESYNC' })).toHaveLength(1);
    expect(await db.matchSyncLog.count()).toBe(1);
    const manual = await mkMatch();
    await expectError(await rs(manual.id), 422, 'MATCH_NOT_FROM_PROVIDER');
    const foreign = await mkMatch({
      provider: 'api-sports:football',
      externalId: '1',
      source: 'API',
    });
    await expectError(await rs(foreign.id), 422, 'MATCH_NOT_FROM_PROVIDER');
    await expectError(await rs('nope'), 404, 'NOT_FOUND');
    expect((await rs(m.id, { releaseOverride: 'yes' })).status).toBe(400);
  });

  it('override: без release — skippedOverridden; с release — override снят, статус провайдера применён', async () => {
    const m = await mkApi('fake-1', { startsAt: at(DAY), league: 'League', home: 'H', away: 'A' });
    await POST(override.POST, { status: 'FINISHED', winner: 'AWAY' }, { id: m.id });
    await setFix('fake-1', { status: 'LIVE' });
    const r1 = await jsonOf(await rs(m.id));
    expect(r1.outcome).toBe('skippedOverridden');
    expect(r1.match).toMatchObject({ status: 'FINISHED', winner: 'AWAY' });
    expect(await auditRows({ action: 'MATCH_RESYNC' })).toHaveLength(0);
    const r2 = await jsonOf(await rs(m.id, { releaseOverride: true }));
    expect(r2).toMatchObject({ outcome: 'updated', releasedOverride: true });
    expect(r2.match).toMatchObject({ status: 'LIVE', overriddenAt: null, overriddenBy: null });
    expect((await auditRows({ action: 'MATCH_RESYNC' }))[0]!.meta).toMatchObject({
      releasedOverride: true,
    });
  });

  it('release отменённого админом матча применяет снимок провайдера; release в SETTLED/FINISHED → 409 ROUND_NOT_EDITABLE', async () => {
    const m = await mkApi('fake-1', { startsAt: at(DAY), league: 'League', home: 'H', away: 'A' });
    await POST(cancel.POST, undefined, { id: m.id });
    await setFix('fake-1', { status: 'SCHEDULED' });
    const r = await jsonOf(await rs(m.id, { releaseOverride: true }));
    expect(r.match.status).toBe('SCHEDULED');
    const g = await mkGame({ matches: 0, round: { status: 'SETTLED' } });
    const s = await mkApi('fake-s', {
      roundId: g.round.id,
      overriddenBy: admin,
      overriddenAt: T0,
      status: 'FINISHED',
      winner: 'HOME',
    });
    await setFix('fake-s', { status: 'LIVE' });
    await expectError(await rs(s.id, { releaseOverride: true }), 409, 'ROUND_NOT_EDITABLE');
    expect((await db.match.findUniqueOrThrow({ where: { id: s.id } })).overriddenAt).not.toBeNull();
    const t = await mkGame({ matches: 0, tournament: { status: 'FINISHED' } });
    const f = await mkApi('fake-f', { roundId: t.round.id, overriddenBy: admin, overriddenAt: T0 });
    await setFix('fake-f');
    await expectError(await rs(f.id, { releaseOverride: true }), 409, 'ROUND_NOT_EDITABLE');
  });

  it('провайдер не вернул матч → missing; квота → 429 и 502 → ничего не изменено', async () => {
    const m = await mkApi('gone', { startsAt: at(DAY) });
    expect(await jsonOf(await rs(m.id))).toMatchObject({
      outcome: 'missing',
      releasedOverride: false,
    });
    expect(await auditRows()).toHaveLength(0);
    await setFix('gone', { status: 'LIVE' });
    await db.providerUsage.updateMany({ data: { requests: 80 } }); // строка есть после первого resync

    await expectError(await rs(m.id), 429, 'PROVIDER_QUOTA_EXHAUSTED');
    expect((await db.match.findUniqueOrThrow({ where: { id: m.id } })).status).toBe('SCHEDULED');
    await db.providerUsage.deleteMany();
    const { ProviderError } = await import('@kiskis/engine');
    provider.fetchByExternalIds = async () => {
      throw new ProviderError('x');
    };
    await expectError(await rs(m.id), 502, 'PROVIDER_ERROR');
    useTestDeps(clock, null);
    await expectError(await rs(m.id), 404, 'NOT_FOUND');
  });
});

describe.skipIf(!hasDb)('массовые действия (BE-41)', () => {
  const doBulk = (b: unknown) => POST(bulk.POST, b);

  it('cancel: независимо, порядок сохраняется, unchanged/NOT_FOUND, записи с общим bulkId', async () => {
    const a = await mkMatch();
    const b = await mkMatch();
    const done = await mkMatch({ status: 'CANCELLED' });
    const res = await jsonOf(
      await doBulk({ action: 'cancel', matchIds: [a.id, 'nope', done.id, b.id] }),
    );
    expect(res.results).toEqual([
      { matchId: a.id, ok: true, outcome: 'changed' },
      { matchId: 'nope', ok: false, error: { code: 'NOT_FOUND', message: expect.any(String) } },
      { matchId: done.id, ok: true, outcome: 'unchanged' },
      { matchId: b.id, ok: true, outcome: 'changed' },
    ]);
    const rows = await auditRows({ action: 'MATCH_CANCEL' });
    expect(rows).toHaveLength(2);
    expect(new Set(rows.map((r) => (r.meta as Json).bulkId))).toEqual(new Set([res.bulkId]));
  });

  it('reschedule: shiftMinutes и startsAt; частичный успех (LIVE → MATCH_NOT_RESCHEDULABLE)', async () => {
    const g = await mkGame({ matches: 0, round: { lockAt: at(4 * H) } });
    const basket = await mkMatch({ roundId: g.round.id, startsAt: at(5 * H) });
    const live = await mkMatch({ status: 'LIVE' });
    const res = await jsonOf(
      await doBulk({ action: 'reschedule', matchIds: [basket.id, live.id], shiftMinutes: 60 }),
    );
    expect(res.results[0]).toEqual({ matchId: basket.id, ok: true, outcome: 'changed' });
    expect(res.results[1]).toMatchObject({ ok: false, error: { code: 'MATCH_NOT_RESCHEDULABLE' } });
    expect(
      (await db.match.findUniqueOrThrow({ where: { id: basket.id } })).startsAt.toISOString(),
    ).toBe(at(6 * H).toISOString());
    const rows = await auditRows({ action: 'MATCH_RESCHEDULE' });
    expect(rows).toHaveLength(1);
    expect((rows[0]!.meta as Json).bulkId).toBe(res.bulkId);
    // один startsAt всем; ниже lockAt — ошибка только у этого матча
    const m2 = await mkMatch();
    const res2 = await jsonOf(
      await doBulk({
        action: 'reschedule',
        matchIds: [m2.id, basket.id],
        startsAt: at(H).toISOString(),
      }),
    );
    expect(res2.results[0].ok).toBe(true);
    expect(res2.results[1]).toMatchObject({ ok: false, error: { code: 'LOCK_AFTER_KICKOFF' } });
    // повтор того же сдвига к уже сдвинутому — снова changed; одинаковое время — unchanged
    const res3 = await jsonOf(
      await doBulk({ action: 'reschedule', matchIds: [m2.id], startsAt: at(H).toISOString() }),
    );
    expect(res3.results[0].outcome).toBe('unchanged');
  });

  it('валидация: весь запрос отклонён, ничего не изменено', async () => {
    const a = await mkMatch();
    for (const b of [
      { action: 'reschedule', matchIds: [a.id] },
      { action: 'reschedule', matchIds: [a.id], shiftMinutes: 5, startsAt: at(H).toISOString() },
      { action: 'cancel', matchIds: [a.id], releaseOverride: true },
      { action: 'cancel', matchIds: Array.from({ length: 51 }, (_, i) => `m${i}`) },
      { action: 'cancel', matchIds: [] },
      { action: 'override', matchIds: [a.id] },
    ])
      await expectError(await doBulk(b), 400, 'VALIDATION_ERROR');
    expect((await db.match.findUniqueOrThrow({ where: { id: a.id } })).status).toBe('SCHEDULED');
    expect(await auditRows()).toHaveLength(0);
  });

  it('resync: пакет по виду спорта; MANUAL → MATCH_NOT_FROM_PROVIDER; квота посреди → оставшиеся PROVIDER_QUOTA_EXHAUSTED', async () => {
    const f1 = await mkApi('fake-1', { startsAt: at(DAY), league: 'League', home: 'H', away: 'A' });
    const manual = await mkMatch();
    await setFix('fake-1', { status: 'LIVE' });
    const res = await jsonOf(await doBulk({ action: 'resync', matchIds: [f1.id, manual.id] }));
    expect(res.results[0]).toEqual({ matchId: f1.id, ok: true, outcome: 'updated' });
    expect(res.results[1]).toMatchObject({ ok: false, error: { code: 'MATCH_NOT_FROM_PROVIDER' } });
    expect(((await auditRows({ action: 'MATCH_RESYNC' }))[0]!.meta as Json).bulkId).toBe(
      res.bulkId,
    );
    // 25 футбольных матчей = 2 пакета по 20; на втором запросе квота кончается
    const many: string[] = [];
    for (let i = 0; i < 25; i++) many.push((await mkApi(`q-${i}`, { startsAt: at(DAY) })).id);
    await db.providerUsage.updateMany({ data: { requests: 79 } });
    const res2 = await jsonOf(await doBulk({ action: 'resync', matchIds: many }));
    expect(res2.results.slice(0, 20).every((r: Json) => r.ok)).toBe(true);
    expect(
      res2.results
        .slice(20)
        .every((r: Json) => !r.ok && r.error.code === 'PROVIDER_QUOTA_EXHAUSTED'),
    ).toBe(true);
    expect(res2.results).toHaveLength(25);
  });

  it('cancel матча SETTLED-раунда подчиняется правилам одиночного cancel (ROUND_RESETTLE_FORBIDDEN)', async () => {
    const g = await mkGame({
      matches: 0,
      round: { status: 'SETTLED' },
      tournament: { status: 'FINISHED' },
    });
    const m = await mkMatch({ roundId: g.round.id, status: 'FINISHED', winner: 'HOME' });
    const res = await jsonOf(await doBulk({ action: 'cancel', matchIds: [m.id] }));
    expect(res.results[0]).toMatchObject({
      ok: false,
      error: { code: 'ROUND_RESETTLE_FORBIDDEN' },
    });
    expect((await db.match.findUniqueOrThrow({ where: { id: m.id } })).status).toBe('FINISHED');
  });
});

describe.skipIf(!hasDb)('«Добавить в раунд» и конструктор раунда (BE-43)', () => {
  const add = (roundId: string, matchIds: string[]) =>
    POST(roundAdd.POST, { matchIds }, { roundId });
  const construct = (tournamentId: string, body: unknown) =>
    POST(tRounds.POST, body, { id: tournamentId });

  it('add: состав ∪ matchIds, одна запись ROUND_MATCHES_SET, повтор — без записи, лимит 5 проверяется первым', async () => {
    const g = await mkGame({ matches: 1, round: { lockAt: at(DAY) } });
    await db.match.update({ where: { id: g.matches[0]!.id }, data: { startsAt: at(DAY + H) } });
    const m = await mkMatch({ startsAt: at(DAY) });
    const r = await jsonOf(await add(g.round.id, [m.id]));
    expect(r.matchIds.sort()).toEqual([g.matches[0]!.id, m.id].sort());
    const rows = await auditRows({ action: 'ROUND_MATCHES_SET' });
    expect(rows).toHaveLength(1);
    expect((rows[0]!.meta as Json).after.sort()).toEqual([g.matches[0]!.id, m.id].sort());
    expect((await add(g.round.id, [m.id])).status).toBe(200);
    expect(await auditRows({ action: 'ROUND_MATCHES_SET' })).toHaveLength(1);
    const four = await Promise.all(
      [1, 2, 3, 4].map(() => mkMatch({ startsAt: at(DAY + H), status: 'CANCELLED' })),
    );
    // 6 в новом составе → ROUND_MATCH_LIMIT раньше проверок матчей (они CANCELLED)
    await expectError(
      await add(
        g.round.id,
        four.map((x) => x.id),
      ),
      422,
      'ROUND_MATCH_LIMIT',
    );
    const after = await db.match.count({ where: { roundId: g.round.id } });
    expect(after).toBe(2);
    await expectError(await add('nope', [m.id]), 404, 'NOT_FOUND');
    expect((await POST(roundAdd.POST, { matchIds: [] }, { roundId: g.round.id })).status).toBe(400);
    expect(
      (await POST(roundAdd.POST, { matchIds: ['a', 'a'] }, { roundId: g.round.id })).status,
    ).toBe(400);
    // те же проверки, что у PUT
    const settled = await mkGame({ matches: 0, round: { status: 'SETTLED' } });
    await expectError(await add(settled.round.id, [m.id]), 409, 'ROUND_NOT_EDITABLE');
    const other = await mkGame({ matches: 1 });
    await expectError(await add(g.round.id, [other.matches[0]!.id]), 409, 'MATCH_IN_OTHER_ROUND');
    const bb = await mkMatch({ sport: 'BASKETBALL', startsAt: at(DAY + H) });
    await expectError(await add(g.round.id, [bb.id]), 422, 'SPORT_MISMATCH');
    const early = await mkMatch({ startsAt: at(H) });
    await expectError(await add(g.round.id, [early.id]), 422, 'LOCK_AFTER_KICKOFF');
    const fin = await mkMatch({ startsAt: at(DAY + H), status: 'FINISHED', winner: 'HOME' });
    await expectError(await add(g.round.id, [fin.id]), 422, 'MATCH_NOT_PREDICTABLE');
    // PUT продолжает работать
    expect(
      (
        await call(roundMatches.PUT, {
          method: 'PUT',
          user: admin,
          params: { roundId: g.round.id },
          body: { matchIds: [m.id] },
        })
      ).status,
    ).toBe(200);
  });

  it('конструктор: lockAt = самый ранний старт, index = max + 1, одна ROUND_CREATE с matchIds', async () => {
    const t = await mkTournament({ status: 'OPEN' });
    await mkRound(t.id, { index: 1, lockAt: at(H) });
    const a = await mkMatch({ startsAt: at(2 * DAY) });
    const b = await mkMatch({ startsAt: at(DAY) });
    const r = await jsonOf(await construct(t.id, { matchIds: [a.id, b.id] }));
    expect(r).toMatchObject({ index: 2, lockAt: at(DAY).toISOString(), status: 'PENDING' });
    expect(r.matchIds).toEqual([b.id, a.id]);
    const rows = await auditRows({ action: 'ROUND_CREATE' });
    expect(rows).toHaveLength(1);
    expect(rows[0]!.meta).toMatchObject({ index: 2, matchIds: [a.id, b.id] });
    expect(await auditRows({ action: 'ROUND_MATCHES_SET' })).toHaveLength(0);
    expect((await db.match.findUniqueOrThrow({ where: { id: a.id } })).roundId).toBe(r.id);
  });

  it('конструктор: любая ошибка — раунд не создан', async () => {
    const t = await mkTournament({ status: 'OPEN' });
    const ok = await mkMatch({ startsAt: at(DAY) });
    const bb = await mkMatch({ sport: 'BASKETBALL', startsAt: at(DAY) });
    const g = await mkGame({ matches: 1 });
    const past = await mkMatch({ startsAt: at(-H) });
    const count = () => db.round.count({ where: { tournamentId: t.id } });
    await expectError(await construct(t.id, { matchIds: [ok.id, bb.id] }), 422, 'SPORT_MISMATCH');
    await expectError(
      await construct(t.id, { matchIds: [g.matches[0]!.id] }),
      409,
      'MATCH_IN_OTHER_ROUND',
    );
    await expectError(
      await construct(t.id, { matchIds: [ok.id], lockAt: at(-H).toISOString() }),
      422,
      'LOCK_IN_PAST',
    );
    await expectError(await construct(t.id, { matchIds: [past.id] }), 422, 'LOCK_IN_PAST');
    await expectError(
      await construct(t.id, { matchIds: [ok.id], lockAt: at(2 * DAY).toISOString() }),
      422,
      'LOCK_AFTER_KICKOFF',
    );
    await expectError(
      await construct(t.id, { matchIds: ['1', '2', '3', '4', '5', '6'] }),
      400,
      'VALIDATION_ERROR',
    );
    await expectError(await construct(t.id, { matchIds: ['nope'] }), 404, 'NOT_FOUND');
    expect(await count()).toBe(0); // ни одна ошибка не оставила раунд
    const fin = await mkTournament({ status: 'FINISHED', slug: 'fin' });
    await expectError(await construct(fin.id, { matchIds: [ok.id] }), 409, 'ROUND_NOT_EDITABLE');
    await mkRound(t.id, { index: 1 });
    await expectError(
      await construct(t.id, { matchIds: [ok.id], index: 1 }),
      409,
      'ROUND_INDEX_TAKEN',
    );
    expect(await db.round.count({ where: { tournamentId: t.id } })).toBe(1);
    expect((await db.match.findUniqueOrThrow({ where: { id: ok.id } })).roundId).toBeNull();
  });

  it('без matchIds — прежнее поведение: lockAt обязателен, index по умолчанию max + 1', async () => {
    const t = await mkTournament({ status: 'OPEN' });
    await expectError(await construct(t.id, { index: 1 }), 400, 'VALIDATION_ERROR');
    const r = await jsonOf(await construct(t.id, { lockAt: at(DAY).toISOString() }));
    expect(r).toMatchObject({ index: 1, matchIds: [] });
    const r2 = await jsonOf(await construct(t.id, { lockAt: at(DAY).toISOString() }));
    expect(r2.index).toBe(2);
  });
});

describe.skipIf(!hasDb)('ручной матч с соревнованием', () => {
  const create = (b: unknown) => POST(matches.POST, b);
  const base = { sport: 'FOOTBALL', home: 'A', away: 'B', startsAt: at(DAY).toISOString() };

  it('league по умолчанию = имя соревнования; 404; SPORT_MISMATCH; без competitionId league обязателен', async () => {
    const epl = await mkComp();
    const r = await create({
      ...base,
      competitionId: epl.id,
      season: '2026',
      stage: 'R1',
      venue: 'V',
    });
    expect(r.status).toBe(201);
    expect(await jsonOf(r)).toMatchObject({
      league: 'Seed Premier',
      source: 'MANUAL',
      competition: { id: epl.id },
      season: '2026',
      stage: 'R1',
      venue: 'V',
    });
    await expectError(await create({ ...base, competitionId: 'nope' }), 404, 'NOT_FOUND');
    await expectError(
      await create({ ...base, sport: 'BASKETBALL', competitionId: epl.id }),
      422,
      'SPORT_MISMATCH',
    );
    await expectError(await create(base), 400, 'VALIDATION_ERROR');
    await expectError(await create({ ...base, league: 'x'.repeat(121) }), 400, 'VALIDATION_ERROR');
    expect((await create({ ...base, league: 'L' })).status).toBe(201);
  });

  it('PATCH: привязка/отвязка соревнования, season/stage/venue; sport mismatch', async () => {
    const epl = await mkComp();
    const m = await mkMatch();
    const patch = (b: unknown) =>
      call(card.PATCH, {
        method: 'PATCH',
        user: admin,
        params: { id: m.id },
        body: b,
      });
    expect(await jsonOf(await patch({ competitionId: epl.id, stage: 'R9' }))).toMatchObject({
      competition: { id: epl.id },
      stage: 'R9',
    });
    const rows = await auditRows({ action: 'MATCH_UPDATE' });
    expect((rows[0]!.meta as Json).changes.competitionId).toEqual({ from: null, to: epl.id });
    expect(await jsonOf(await patch({ competitionId: null }))).toMatchObject({ competition: null });
    await expectError(await patch({ competitionId: 'nope' }), 404, 'NOT_FOUND');
    await expectError(
      await patch({ sport: 'BASKETBALL', competitionId: epl.id }),
      422,
      'SPORT_MISMATCH',
    );
  });
});
