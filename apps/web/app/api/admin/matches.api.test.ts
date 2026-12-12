import { beforeEach, describe, expect, it } from 'vitest';
import {
  FakeSportsProvider,
  ProviderError,
  type FakeProviderStore,
  type SportsProvider,
} from '@kiskis/engine';
import * as matches from './matches/route';
import * as matchImport from './matches/import/route';
import * as match from './matches/[id]/route';
import * as cancel from './matches/[id]/cancel/route';
import * as override from './matches/[id]/override/route';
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
let admin: string;

class MemStore implements FakeProviderStore {
  h: Record<string, string> = {};
  async hget(_k: string, f: string) {
    return this.h[f] ?? null;
  }
  async hset(_k: string, f: string, v: string) {
    this.h[f] = v;
  }
  async hgetall() {
    return { ...this.h };
  }
  async del() {
    this.h = {};
  }
}
let store: MemStore;
let provider: FakeSportsProvider;

const list = async (qs = '') => {
  const res = await call(matches.GET, { user: admin, url: `http://x/api/admin/matches${qs}` });
  expect(res.status).toBe(200);
  return (await res.json()) as {
    items: { id: string; league: string }[];
    nextCursor: string | null;
  };
};
const create = (b: unknown) => call(matches.POST, { method: 'POST', user: admin, body: b });
const patch = (id: string, b: unknown) =>
  call(match.PATCH, { method: 'PATCH', user: admin, params: { id }, body: b });
const doCancel = (id: string) => call(cancel.POST, { method: 'POST', user: admin, params: { id } });
const doOverride = (id: string, b: unknown) =>
  call(override.POST, { method: 'POST', user: admin, params: { id }, body: b });
const imp = (b: unknown) => call(matchImport.POST, { method: 'POST', user: admin, body: b });

const manual = {
  sport: 'FOOTBALL',
  league: 'Premier',
  home: 'Reds',
  away: 'Blues',
  startsAt: at(5 * H).toISOString(),
};

beforeEach(async () => {
  await resetDb();
  clock.set(T0);
  store = new MemStore();
  provider = new FakeSportsProvider('preview', store);
  useTestDeps(clock, provider);
  admin = (await mkAdmin()).id;
});

describe.skipIf(!hasDb)('admin: matches — список / создание / правка', () => {
  it('GET: фильтры date(UTC) / sport / league / source / status / roundId / unassigned + пагинация', async () => {
    const { round } = await mkGame({ matches: 0 });
    const a = await mkMatch({
      league: 'Premier League',
      startsAt: new Date('2027-03-10T10:00:00Z'),
      roundId: round.id,
    });
    const b = await mkMatch({
      league: 'La Liga',
      sport: 'BASKETBALL',
      startsAt: new Date('2027-03-11T10:00:00Z'),
      source: 'API',
      provider: 'fake',
      externalId: 'f1',
    });
    const c = await mkMatch({
      league: 'Cup',
      startsAt: new Date('2027-03-10T23:59:59Z'),
      status: 'FINISHED',
    });
    const ids = async (qs: string) => (await list(qs)).items.map((m) => m.id).sort();
    expect(await ids('')).toEqual([a.id, b.id, c.id].sort());
    expect(await ids('?date=2027-03-10')).toEqual([a.id, c.id].sort());
    expect(await ids('?sport=BASKETBALL')).toEqual([b.id]);
    expect(await ids('?league=premier')).toEqual([a.id]);
    expect(await ids('?source=API')).toEqual([b.id]);
    expect(await ids('?status=FINISHED')).toEqual([c.id]);
    expect(await ids(`?roundId=${round.id}`)).toEqual([a.id]);
    expect(await ids('?unassigned=true')).toEqual([b.id, c.id].sort());
    const p1 = await list('?limit=2');
    expect(p1.items).toHaveLength(2);
    expect(p1.nextCursor).not.toBeNull();
    const p2 = await list(`?limit=2&cursor=${p1.nextCursor}`);
    expect(p2.items).toHaveLength(1);
    expect(p2.nextCursor).toBeNull();
    for (const bad of ['?sport=TENNIS', '?date=10-03-2027', '?status=X', '?limit=0'])
      await expectError(
        await call(matches.GET, { user: admin, url: `http://x/${bad}` }),
        400,
        'VALIDATION_ERROR',
      );
    expect(await auditRows()).toHaveLength(0);
  });

  it('POST: ручное создание — source=MANUAL, roundId=null, SCHEDULED, аудит MATCH_CREATE с логотипами', async () => {
    const res = await create({
      ...manual,
      homeLogoUrl: 'https://cdn.example/a.png',
      awayLogoUrl: '/api/uploads/logos/' + 'a'.repeat(32) + '.png',
    });
    expect(res.status).toBe(201);
    const m = (await res.json()) as { id: string };
    expect(m).toMatchObject({
      source: 'MANUAL',
      roundId: null,
      status: 'SCHEDULED',
      provider: null,
      startsAt: manual.startsAt,
    });
    const rows = await auditRows({ action: 'MATCH_CREATE' });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ actorId: admin, entityType: 'Match', entityId: m.id });
    expect(rows[0]!.meta).toEqual({
      homeLogoUrl: 'https://cdn.example/a.png',
      awayLogoUrl: '/api/uploads/logos/' + 'a'.repeat(32) + '.png',
    });
  });

  it.each([
    ['sport', { sport: 'TENNIS' }],
    ['пустая лига', { league: '' }],
    ['startsAt', { startsAt: 'soon' }],
    ['javascript: в логотипе', { homeLogoUrl: 'javascript:alert(1)' }],
    ['data: в логотипе', { homeLogoUrl: 'data:image/svg+xml;base64,AAAA' }],
    ['относительный путь вне uploads', { homeLogoUrl: '/etc/passwd' }],
    ['source из тела', { source: 'API' }],
  ])('POST: 400 (%s)', async (_n, over) => {
    await expectError(await create({ ...manual, ...over }), 400, 'VALIDATION_ERROR');
    expect(await db.match.count()).toBe(0);
    expect(await auditRows()).toHaveLength(0);
  });

  describe('PATCH', () => {
    it('правит поля; аудит MATCH_UPDATE с changes и логотипами; повтор — без записи; логотип можно сбросить null', async () => {
      const m = await mkMatch({ homeLogoUrl: 'https://cdn.example/old.png' });
      const res = await patch(m.id, {
        league: 'New League',
        homeLogoUrl: 'https://cdn.example/new.png',
      });
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({
        league: 'New League',
        homeLogoUrl: 'https://cdn.example/new.png',
      });
      const rows = await auditRows({ action: 'MATCH_UPDATE' });
      expect(rows).toHaveLength(1);
      expect(rows[0]!.meta).toEqual({
        changes: {
          league: { from: 'League', to: 'New League' },
          homeLogoUrl: { from: 'https://cdn.example/old.png', to: 'https://cdn.example/new.png' },
        },
        homeLogoUrl: 'https://cdn.example/new.png',
      });
      await patch(m.id, { league: 'New League' });
      expect(await auditRows({ action: 'MATCH_UPDATE' })).toHaveLength(1);
      expect(
        ((await (await patch(m.id, { homeLogoUrl: null })).json()) as { homeLogoUrl: null })
          .homeLogoUrl,
      ).toBeNull();
      expect(await auditRows({ action: 'MATCH_UPDATE' })).toHaveLength(2);
    });

    it('результат/статус через PATCH запрещены (400); 404; пустой патч → 400', async () => {
      const m = await mkMatch();
      await expectError(await patch(m.id, { status: 'FINISHED' }), 400, 'VALIDATION_ERROR');
      await expectError(await patch(m.id, { winner: 'HOME' }), 400, 'VALIDATION_ERROR');
      await expectError(await patch(m.id, {}), 400, 'VALIDATION_ERROR');
      await expectError(await patch('nope', { league: 'x' }), 404, 'NOT_FOUND');
      expect(await auditRows()).toHaveLength(0);
    });

    it('матч в раунде: startsAt < lockAt → 422; sport ≠ турнира → 422; SETTLED-раунд → 409 (LOCKED можно, GGG-117)', async () => {
      const {
        round,
        matches: [m],
      } = await mkGame({ matches: 1 });
      await expectError(
        await patch(m!.id, { startsAt: at(H).toISOString() }),
        422,
        'LOCK_AFTER_KICKOFF',
      );
      await expectError(await patch(m!.id, { sport: 'BASKETBALL' }), 422, 'SPORT_MISMATCH');
      expect((await patch(m!.id, { startsAt: at(6 * H).toISOString() })).status).toBe(200);
      // GGG-117: PATCH startsAt подчиняется правилам «Перенести время» — LOCKED-раунд допустим, SETTLED — нет.
      await db.round.update({ where: { id: round.id }, data: { status: 'LOCKED' } });
      expect((await patch(m!.id, { startsAt: at(7 * H).toISOString() })).status).toBe(200);
      await db.round.update({ where: { id: round.id }, data: { status: 'SETTLED' } });
      await expectError(
        await patch(m!.id, { startsAt: at(8 * H).toISOString() }),
        409,
        'ROUND_NOT_EDITABLE',
      );
      expect((await patch(m!.id, { home: 'Renamed' })).status).toBe(200); // имена можно и в LOCKED
    });
  });
});

describe.skipIf(!hasDb)('admin: matches — импорт из SportsProvider', () => {
  const fixture = (id: string, over: Record<string, unknown> = {}) =>
    provider.setFixture(id, {
      sport: 'FOOTBALL',
      league: 'Premier',
      home: 'H',
      away: 'A',
      startsAt: at(5 * H).toISOString(),
      status: 'SCHEDULED',
      ...over,
    } as never);
  const window = { sport: 'FOOTBALL', from: at(0).toISOString(), to: at(24 * H).toISOString() };

  it('создаёт матчи (source=API, provider=fake), одна запись MATCH_IMPORT с meta.matchIds; повтор не дублирует и не пишет', async () => {
    await fixture('f1');
    await fixture('f2', { league: 'Other' });
    await fixture('f3', { sport: 'BASKETBALL' });
    const res = await imp(window);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { created: number; updated: number; matchIds: string[] };
    expect(body).toMatchObject({ created: 2, updated: 0, skippedOverridden: 0, skippedLocked: 0 });
    const rows = await auditRows({ action: 'MATCH_IMPORT' });
    expect(rows).toHaveLength(1);
    expect((rows[0]!.meta as { matchIds: string[] }).matchIds.sort()).toEqual(
      [...body.matchIds].sort(),
    );
    const all = await db.match.findMany();
    expect(all).toHaveLength(2);
    expect(
      all.every((m) => m.source === 'API' && m.provider === 'fake' && m.roundId === null),
    ).toBe(true);

    const again = (await (await imp(window)).json()) as { created: number; updated: number };
    expect(again).toMatchObject({ created: 0, updated: 0 });
    expect(await db.match.count()).toBe(2);
    expect(await auditRows({ action: 'MATCH_IMPORT' })).toHaveLength(1);
  });

  it('фильтр league; ручное решение (override) не перезаписывается синком', async () => {
    await fixture('f1');
    await fixture('f2', { league: 'Other' });
    await imp({ ...window, league: 'other' });
    expect((await db.match.findMany()).map((m) => m.externalId)).toEqual(['f2']);
    await imp(window);
    const f1 = await db.match.findFirstOrThrow({ where: { externalId: 'f1' } });
    await doOverride(f1.id, { status: 'FINISHED', winner: 'AWAY' });
    await fixture('f1', { status: 'FINISHED', winner: 'HOME', homeScore: 1, awayScore: 0 });
    const res = (await (await imp(window)).json()) as { skippedOverridden: number };
    expect(res.skippedOverridden).toBe(1);
    expect((await db.match.findUniqueOrThrow({ where: { id: f1.id } })).winner).toBe('AWAY');
  });

  it('изменения у провайдера → updated + новая запись аудита', async () => {
    await fixture('f1');
    await imp(window);
    await fixture('f1', { status: 'LIVE' });
    expect(((await (await imp(window)).json()) as { updated: number }).updated).toBe(1);
    expect(await auditRows({ action: 'MATCH_IMPORT' })).toHaveLength(2);
  });

  it('сбой провайдера → 502 PROVIDER_ERROR, данные и аудит не меняются (BE-31)', async () => {
    const failing: SportsProvider = {
      providerName: () => 'fake',
      fetchFixtures: async () => {
        throw new ProviderError('upstream down');
      },
      fetchByExternalIds: async () => [],
      searchCompetitions: async () => [],
      getCompetition: async () => null,
      fetchCompetitionFixtures: async () => [],
    };
    useTestDeps(clock, failing);
    await expectError(await imp(window), 502, 'PROVIDER_ERROR');
    expect(await db.match.count()).toBe(0);
    expect(await auditRows()).toHaveLength(0);
  });

  it('400: from > to, неверное тело; провайдер не настроен → 404', async () => {
    await expectError(
      await imp({ ...window, from: at(48 * H).toISOString() }),
      400,
      'VALIDATION_ERROR',
    );
    await expectError(await imp({ sport: 'FOOTBALL' }), 400, 'VALIDATION_ERROR');
    useTestDeps(clock, null);
    await expectError(await imp(window), 404, 'NOT_FOUND');
    expect(await auditRows()).toHaveLength(0);
  });

  it('сбой провайдера → 502 PROVIDER_ERROR (не 404 «нет провайдера»), данные не меняются', async () => {
    const failing: SportsProvider = {
      providerName: () => 'fail',
      fetchFixtures: async () => {
        throw new ProviderError('upstream 500');
      },
      fetchByExternalIds: async () => [],
      searchCompetitions: async () => [],
      getCompetition: async () => null,
      fetchCompetitionFixtures: async () => [],
    };
    useTestDeps(clock, failing);
    const res = await imp(window);
    expect(res.status).toBe(502);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('PROVIDER_ERROR');
    expect(await db.match.count()).toBe(0);
    expect(await auditRows()).toHaveLength(0);
  });
});

describe.skipIf(!hasDb)('admin: matches — cancel', () => {
  it('cancel: CANCELLED, overriddenBy/At, аудит MATCH_CANCEL; повтор — 200 без записи', async () => {
    const {
      matches: [m1],
    } = await mkGame({ matches: 2 });
    const res = await doCancel(m1!.id);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      status: 'CANCELLED',
      overriddenBy: admin,
      overriddenAt: T0.toISOString(),
    });
    const rows = await auditRows({ action: 'MATCH_CANCEL' });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ entityType: 'Match', entityId: m1!.id, actorId: admin });
    clock.set(at(H));
    expect((await doCancel(m1!.id)).status).toBe(200);
    expect(await auditRows({ action: 'MATCH_CANCEL' })).toHaveLength(1);
    expect((await db.match.findUniqueOrThrow({ where: { id: m1!.id } })).overriddenAt).toEqual(T0);
    await expectError(await doCancel('nope'), 404, 'NOT_FOUND');
  });

  it('отмена всех матчей раунда → needsAdminDecision; не всех — нет; никто не выбывает', async () => {
    const {
      tournament,
      round,
      matches: [m1, m2],
    } = await mkGame({ matches: 2 });
    const u = await mkUser();
    await mkEntry(u.id, tournament.id);
    await doCancel(m1!.id);
    expect((await db.round.findUniqueOrThrow({ where: { id: round.id } })).needsAdminDecision).toBe(
      false,
    );
    await doCancel(m2!.id);
    expect((await db.round.findUniqueOrThrow({ where: { id: round.id } })).needsAdminDecision).toBe(
      true,
    );
    expect((await db.entry.findFirstOrThrow()).status).toBe('ALIVE');
  });

  it('матч без раунда отменяется без пересчёта', async () => {
    const m = await mkMatch();
    expect((await doCancel(m.id)).status).toBe(200);
  });
});

describe.skipIf(!hasDb)('admin: matches — override', () => {
  it('валидация: FINISHED требует winner; winner без FINISHED; DRAW в баскетболе; счёт ≠ winner; пустое тело → 400', async () => {
    const f = await mkMatch();
    const bk = await mkMatch({ sport: 'BASKETBALL' });
    for (const b of [
      {},
      { status: 'FINISHED' },
      { winner: 'HOME' },
      { status: 'FINISHED', winner: 'HOME', homeScore: 0, awayScore: 1 },
      { status: 'CANCELLED' },
      { status: 'FINISHED', winner: 'HOME', foo: 1 },
    ])
      await expectError(await doOverride(f.id, b), 400, 'VALIDATION_ERROR');
    await expectError(
      await doOverride(bk.id, { status: 'FINISHED', winner: 'DRAW' }),
      400,
      'VALIDATION_ERROR',
    );
    await expectError(await doOverride('nope', { status: 'LIVE' }), 404, 'NOT_FOUND');
    expect(await auditRows()).toHaveLength(0);
  });

  it('ручной результат: FINISHED + winner + счёт, overriddenBy/At, аудит MATCH_OVERRIDE; повтор идемпотентен', async () => {
    const m = await mkMatch();
    const res = await doOverride(m.id, {
      status: 'FINISHED',
      winner: 'HOME',
      homeScore: 2,
      awayScore: 1,
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      status: 'FINISHED',
      winner: 'HOME',
      homeScore: 2,
      awayScore: 1,
      overriddenBy: admin,
      overriddenAt: T0.toISOString(),
    });
    const rows = await auditRows({ action: 'MATCH_OVERRIDE' });
    expect(rows).toHaveLength(1);
    expect(rows[0]!.meta).toMatchObject({
      before: { status: 'SCHEDULED' },
      after: { status: 'FINISHED', winner: 'HOME' },
    });
    clock.set(at(H));
    await doOverride(m.id, { status: 'FINISHED', winner: 'HOME', homeScore: 2, awayScore: 1 });
    expect(await auditRows({ action: 'MATCH_OVERRIDE' })).toHaveLength(1);
    expect((await db.match.findUniqueOrThrow({ where: { id: m.id } })).overriddenAt).toEqual(T0);
  });

  it('повторная активация CANCELLED/FINISHED → SCHEDULED/LIVE сбрасывает результат', async () => {
    const m = await mkMatch({ status: 'FINISHED', winner: 'HOME', homeScore: 1, awayScore: 0 });
    const res = await doOverride(m.id, { status: 'LIVE' });
    expect(await res.json()).toMatchObject({
      status: 'LIVE',
      winner: null,
      homeScore: null,
      awayScore: null,
    });
    const c = await mkMatch({ status: 'CANCELLED' });
    expect(
      ((await (await doOverride(c.id, { status: 'SCHEDULED' })).json()) as { status: string })
        .status,
    ).toBe('SCHEDULED');
  });

  it('LOCKED-раунд: override последнего матча сразу рассчитывает раунд (выбывание + победитель)', async () => {
    const {
      tournament,
      round,
      matches: [m1, m2],
    } = await mkGame({
      matches: 2,
      tournament: { status: 'RUNNING' },
      round: { status: 'LOCKED' },
    });
    const good = await mkUser();
    const bad = await mkUser();
    const eg = await mkEntry(good.id, tournament.id);
    const eb = await mkEntry(bad.id, tournament.id);
    for (const [e, picks] of [
      [eg, ['HOME', 'AWAY']],
      [eb, ['HOME', 'HOME']],
    ] as const) {
      await db.prediction.create({ data: { entryId: e.id, matchId: m1!.id, pick: picks[0] } });
      await db.prediction.create({ data: { entryId: e.id, matchId: m2!.id, pick: picks[1] } });
    }
    await doOverride(m1!.id, { status: 'FINISHED', winner: 'HOME' });
    expect((await db.round.findUniqueOrThrow({ where: { id: round.id } })).status).toBe('LOCKED'); // второй матч ещё не готов
    await doOverride(m2!.id, { status: 'FINISHED', winner: 'AWAY' });
    expect((await db.round.findUniqueOrThrow({ where: { id: round.id } })).status).toBe('SETTLED');
    expect(await db.entry.findUniqueOrThrow({ where: { id: eb.id } })).toMatchObject({
      status: 'ELIMINATED',
      eliminationReason: 'ROUND',
      eliminatedInRound: 1,
    });
    expect((await db.entry.findUniqueOrThrow({ where: { id: eg.id } })).status).toBe('WINNER');
    expect((await db.tournament.findUniqueOrThrow({ where: { id: tournament.id } })).status).toBe(
      'FINISHED',
    );
    const last = (await auditRows({ action: 'MATCH_OVERRIDE' })).at(-1)!;
    expect((last.meta as { changedEntryIds: string[] }).changedEntryIds).toEqual([eb.id]);
  });

  describe('SETTLED-раунд: пересчёт с нуля (SPEC §9 п.4)', () => {
    /** 2 раунда RUNNING-турнира: r1 SETTLED (m1 HOME), p1 угадал, p2 нет (ELIMINATED/ROUND, idx 1), p3 забанен/BAN. */
    async function setup(opts: { lastSettled?: boolean } = {}) {
      const tournament = await mkTournament({ status: 'RUNNING' });
      const r1 = await mkRound(tournament.id, { index: 1, status: 'SETTLED', lockAt: at(-10 * H) });
      const m1 = await mkMatch({
        roundId: r1.id,
        status: 'FINISHED',
        winner: 'HOME',
        homeScore: 1,
        awayScore: 0,
        startsAt: at(-9 * H),
      });
      const r2 = await mkRound(tournament.id, {
        index: 2,
        status: opts.lastSettled === false ? 'SETTLED' : 'PENDING',
        lockAt: at(10 * H),
      });
      const p1 = await mkUser();
      const p2 = await mkUser();
      const p3 = await mkUser({ isBanned: true });
      const p4 = await mkUser();
      const p5 = await mkUser();
      const e1 = await mkEntry(p1.id, tournament.id);
      const e2 = await mkEntry(p2.id, tournament.id, 'ELIMINATED', {
        eliminatedInRound: 1,
        eliminationReason: 'ROUND',
      });
      const e3 = await mkEntry(p3.id, tournament.id, 'ELIMINATED', {
        eliminatedInRound: 1,
        eliminationReason: 'BAN',
      });
      // e4 — ещё один живой (угадал HOME), e5 — ещё один выбывший по ROUND (AWAY): турнир не должен завершаться сам
      const e4 = await mkEntry(p4.id, tournament.id);
      const e5 = await mkEntry(p5.id, tournament.id, 'ELIMINATED', {
        eliminatedInRound: 1,
        eliminationReason: 'ROUND',
      });
      await db.prediction.create({ data: { entryId: e1.id, matchId: m1.id, pick: 'HOME' } });
      await db.prediction.create({ data: { entryId: e4.id, matchId: m1.id, pick: 'HOME' } });
      await db.prediction.create({ data: { entryId: e5.id, matchId: m1.id, pick: 'AWAY' } });
      await db.prediction.create({ data: { entryId: e2.id, matchId: m1.id, pick: 'AWAY' } });
      await db.prediction.create({ data: { entryId: e3.id, matchId: m1.id, pick: 'AWAY' } });
      return { tournament, r1, r2, m1, e1, e2, e3, e4, e5 };
    }

    it('override результата: «воскрешает» ELIMINATED(ROUND), выбивает ALIVE; BAN не трогает; meta.resettledRoundId/changedEntryIds; повтор — без записи', async () => {
      const { r1, m1, e1, e2, e3, e4, e5 } = await setup();
      const res = await doOverride(m1.id, { status: 'FINISHED', winner: 'AWAY' });
      expect(res.status).toBe(200);
      expect(await db.entry.findUniqueOrThrow({ where: { id: e2.id } })).toMatchObject({
        status: 'ALIVE',
        eliminatedInRound: null,
        eliminationReason: null,
      });
      expect(await db.entry.findUniqueOrThrow({ where: { id: e1.id } })).toMatchObject({
        status: 'ELIMINATED',
        eliminatedInRound: 1,
        eliminationReason: 'ROUND',
      });
      expect(await db.entry.findUniqueOrThrow({ where: { id: e3.id } })).toMatchObject({
        status: 'ELIMINATED',
        eliminationReason: 'BAN',
      });
      const rows = await auditRows({ action: 'MATCH_OVERRIDE' });
      expect(rows).toHaveLength(1);
      const meta = rows[0]!.meta as { resettledRoundId: string; changedEntryIds: string[] };
      expect(meta.resettledRoundId).toBe(r1.id);
      expect(meta.changedEntryIds.sort()).toEqual([e1.id, e2.id, e4.id, e5.id].sort());
      await doOverride(m1.id, { status: 'FINISHED', winner: 'AWAY' });
      expect(await auditRows({ action: 'MATCH_OVERRIDE' })).toHaveLength(1);
      expect((await db.entry.findUniqueOrThrow({ where: { id: e2.id } })).status).toBe('ALIVE');
    });

    it('не последний рассчитанный раунд → 409 ROUND_RESETTLE_FORBIDDEN, ничего не меняется', async () => {
      const { m1, e2 } = await setup({ lastSettled: false });
      await expectError(
        await doOverride(m1.id, { status: 'FINISHED', winner: 'AWAY' }),
        409,
        'ROUND_RESETTLE_FORBIDDEN',
      );
      await expectError(await doCancel(m1.id), 409, 'ROUND_RESETTLE_FORBIDDEN');
      expect((await db.match.findUniqueOrThrow({ where: { id: m1.id } })).winner).toBe('HOME');
      expect((await db.entry.findUniqueOrThrow({ where: { id: e2.id } })).status).toBe(
        'ELIMINATED',
      );
      expect(await auditRows()).toHaveLength(0);
    });

    it('турнир FINISHED → 409; override со status ≠ FINISHED → 409; cancel единственного живого матча → 409', async () => {
      const { tournament, m1 } = await setup();
      await expectError(
        await doOverride(m1.id, { status: 'LIVE' }),
        409,
        'ROUND_RESETTLE_FORBIDDEN',
      );
      await expectError(await doCancel(m1.id), 409, 'ROUND_RESETTLE_FORBIDDEN');
      expect((await db.match.findUniqueOrThrow({ where: { id: m1.id } })).status).toBe('FINISHED');
      await db.tournament.update({ where: { id: tournament.id }, data: { status: 'FINISHED' } });
      await expectError(
        await doOverride(m1.id, { status: 'FINISHED', winner: 'AWAY' }),
        409,
        'ROUND_RESETTLE_FORBIDDEN',
      );
      expect(await auditRows()).toHaveLength(0);
    });

    it('cancel одного из нескольких матчей SETTLED-раунда → пересчёт по оставшимся, аудит MATCH_CANCEL с resettledRoundId', async () => {
      const { r1, m1, e1, e2 } = await setup();
      const m1b = await mkMatch({
        roundId: r1.id,
        status: 'FINISHED',
        winner: 'HOME',
        startsAt: at(-9 * H),
      });
      // e1 угадал m1, но не делал прогноза на m1b → был бы выбит; в базе он ALIVE только если угадал оба — заводим прогноз.
      await db.prediction.create({ data: { entryId: e1.id, matchId: m1b.id, pick: 'AWAY' } }); // e1 ошибся в m1b
      await db.entry.update({
        where: { id: e1.id },
        data: { status: 'ELIMINATED', eliminatedInRound: 1, eliminationReason: 'ROUND' },
      });
      const res = await doCancel(m1b.id);
      expect(res.status).toBe(200);
      expect((await db.entry.findUniqueOrThrow({ where: { id: e1.id } })).status).toBe('ALIVE'); // m1b не учитывается
      expect((await db.entry.findUniqueOrThrow({ where: { id: e2.id } })).status).toBe(
        'ELIMINATED',
      );
      const rows = await auditRows({ action: 'MATCH_CANCEL' });
      expect(rows).toHaveLength(1);
      expect(rows[0]!.meta).toMatchObject({ resettledRoundId: r1.id, changedEntryIds: [e1.id] });
      void m1;
    });
  });

  it('via=simulator попадает в meta (для GGG-25), actor — вызывающий админ', async () => {
    const { overrideMatch, cancelMatch } = await import('@/server/services/admin/matches');
    const m = await mkMatch();
    await overrideMatch(
      { db, clock },
      admin,
      m.id,
      { status: 'FINISHED', winner: 'DRAW', homeScore: 1, awayScore: 1 },
      { via: 'simulator' },
    );
    const m2 = await mkMatch();
    await cancelMatch({ db, clock }, admin, m2.id, { via: 'simulator' });
    const rows = await auditRows();
    expect(rows.map((r) => [r.action, (r.meta as { via: string }).via, r.actorId])).toEqual([
      ['MATCH_OVERRIDE', 'simulator', admin],
      ['MATCH_CANCEL', 'simulator', admin],
    ]);
  });
});
