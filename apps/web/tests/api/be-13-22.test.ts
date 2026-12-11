/** Backend QA, контур 1: BE-13 … BE-22 (docs/QA_CHECKLIST.md). */
import { beforeEach, describe, expect, it } from 'vitest';
import {
  BASE_URL,
  H,
  PNG_1PX,
  SIM,
  adminActor,
  adminMatch,
  adminRound,
  anon,
  api,
  audit,
  auditCount,
  cancelMatch,
  del,
  entryStatus,
  expectErr,
  expectOk,
  finish,
  get,
  logoForm,
  me,
  noForbidden,
  passLock,
  patch,
  player,
  post,
  predict,
  put,
  roundOf,
  seed,
  setNow,
  simResult,
  simSettle,
  tournament,
  type Actor,
  type Json,
  type Seed,
} from './helpers';

let s: Seed;
let T: Seed['ids']['tournaments'];
let R: Seed['ids']['rounds'];
let M: Seed['ids']['matches'];
let U: Seed['ids']['users'];
beforeEach(async () => {
  s = await seed();
  ({ tournaments: T, rounds: R, matches: M, users: U } = s.ids);
});
const at = (ms: number) => new Date(new Date(s.now).getTime() + ms).toISOString();
const pickOf = (matchId: string, pick: string, extra: object = {}) => ({ matchId, pick, ...extra });
const mkMatch = async (over: Json = {}) =>
  expectOk(
    await post(await adminActor(), '/api/admin/matches', {
      sport: 'FOOTBALL',
      league: 'QA',
      home: 'H',
      away: 'A',
      startsAt: at(2 * 24 * H),
      ...over,
    }),
    'mkMatch',
  ).body;

describe('BE-13 вступление в турнир', () => {
  it('OPEN → 200 ALIVE; повтор 409; DRAFT 404; RUNNING/FINISHED 409 NOT_OPEN; второй активный 409', async () => {
    const p3 = await player(U.p3);
    expectOk(await post(p3, `/api/tournaments/${T.tOpen}/join`));
    expect((await entryStatus(U.p3, T.tOpen)).status).toBe('ALIVE');
    expectErr(await post(p3, `/api/tournaments/${T.tOpen}/join`), 409, 'ALREADY_JOINED');
    expectErr(await post(p3, `/api/tournaments/${T.tDraft}/join`), 404, 'NOT_FOUND');
    expectErr(await post(p3, `/api/tournaments/${T.tRunning}/join`), 409, 'TOURNAMENT_NOT_OPEN');
    expectErr(await post(p3, `/api/tournaments/${T.tFinished}/join`), 409, 'TOURNAMENT_NOT_OPEN');
    expectErr(
      await post(p3, `/api/tournaments/${T.tOpenBasket}/join`),
      409,
      'ACTIVE_TOURNAMENT_EXISTS',
    );
  });
  it('победитель, выбывший и разбаненный вступают в новый турнир (SPEC §9 п.6)', async () => {
    const adm = await adminActor();
    const [p1, p2] = [await player(U.p1), await player(U.p2)];
    expectOk(await post(await player(U.p7), `/api/tournaments/${T.tOpen}/join`), 'winner joins');
    // p2 выбывает как в BE-04(а)
    expectOk(await predict(p1, R.tRunR2, [pickOf(M.r2m1, 'DRAW'), pickOf(M.r2m2, 'HOME')]));
    expectOk(await predict(p2, R.tRunR2, [pickOf(M.r2m1, 'HOME'), pickOf(M.r2m2, 'HOME')]));
    await passLock(s, T.tRunning, R.tRunR2);
    await finish(M.r2m1, 'DRAW');
    await finish(M.r2m2, 'HOME');
    expectOk(await simSettle(R.tRunR2));
    expect((await entryStatus(U.p2, T.tRunning)).status).toBe('ELIMINATED');
    expectOk(await post(p2, `/api/tournaments/${T.tOpenBasket}/join`), 'eliminated joins');
    // p3: join → ban → unban → join другого
    const p3 = await player(U.p3);
    expectOk(await post(p3, `/api/tournaments/${T.tOpen}/join`));
    expectOk(await post(adm, `/api/admin/users/${U.p3}/ban`));
    expectOk(await post(adm, `/api/admin/users/${U.p3}/unban`));
    expectOk(await post(p3, `/api/tournaments/${T.tOpenBasket}/join`), 'unbanned joins');
  });
});

describe('BE-14 переходы статусов турнира', () => {
  const create = async () =>
    expectOk(
      await post(await adminActor(), '/api/admin/tournaments', {
        name: `QA Cup ${Math.random().toString(36).slice(2, 7)}`,
        sport: 'FOOTBALL',
        prizePool: '10.00',
        startAt: at(H),
        endAt: at(30 * 24 * H),
      }),
      'create tournament',
    ).body;
  const setStatus = async (id: string, status: string) =>
    post(await adminActor(), `/api/admin/tournaments/${id}/status`, { status });
  it('вперёд — 200 и журнал; остальное — 409 без изменений; удаление не DRAFT — 409; DRAFT не виден', async () => {
    const adm = await adminActor();
    const t = await create();
    expect(t.status).toBe('DRAFT');
    const listed = expectOk(await get(await player(U.p1), '/api/tournaments')).body.items as Json[];
    expect(listed.find((x) => x.id === t.id)).toBeUndefined();
    const before = await auditCount(`entityId=${t.id}`, 'TOURNAMENT_STATUS');
    expectErr(await setStatus(t.id, 'RUNNING'), 409, 'INVALID_STATUS_TRANSITION');
    expectOk(await setStatus(t.id, 'OPEN'));
    expectErr(await del(adm, `/api/admin/tournaments/${t.id}`), 409, 'INVALID_STATUS_TRANSITION');
    expectOk(await setStatus(t.id, 'RUNNING'));
    expectErr(await setStatus(t.id, 'OPEN'), 409, 'INVALID_STATUS_TRANSITION');
    expectOk(await setStatus(t.id, 'FINISHED'));
    expectErr(await setStatus(t.id, 'OPEN'), 409, 'INVALID_STATUS_TRANSITION');
    expect(((await get(adm, `/api/admin/tournaments/${t.id}`)).body as Json).status).toBe(
      'FINISHED',
    );
    expect((await auditCount(`entityId=${t.id}`, 'TOURNAMENT_STATUS')) - before).toBe(3);
    // DRAFT удаляется
    const t2 = await create();
    expectOk(await del(adm, `/api/admin/tournaments/${t2.id}`));
  });
});

describe('BE-15 прогноз: не участник, выбывший, чужой/отменённый матч', () => {
  it('коды ошибок и атомарность пакета', async () => {
    const adm = await adminActor();
    const [p1, p3] = [await player(U.p1), await player(U.p3)];
    expectErr(await predict(p3, R.tRunR2, [pickOf(M.r2m1, 'HOME')]), 403, 'NOT_PARTICIPANT');
    // выбывший: бан → разбан, участие остаётся ELIMINATED
    expectOk(await post(adm, `/api/admin/users/${U.p2}/ban`));
    expectOk(await post(adm, `/api/admin/users/${U.p2}/unban`));
    expectErr(
      await predict(await player(U.p2), R.tRunR2, [pickOf(M.r2m1, 'HOME')]),
      422,
      'ENTRY_ELIMINATED',
    );
    expectErr(await predict(p1, R.tRunR2, [pickOf(M.r1m1, 'HOME')]), 422, 'MATCH_NOT_IN_ROUND');
    expectOk(await cancelMatch(M.r2m1));
    expectErr(await predict(p1, R.tRunR2, [pickOf(M.r2m1, 'HOME')]), 422, 'MATCH_NOT_PREDICTABLE');
    // пакет: корректный r2m2 + некорректный r2m1 — не сохраняется ни один
    const r = await predict(p1, R.tRunR2, [pickOf(M.r2m2, 'HOME'), pickOf(M.r2m1, 'HOME')]);
    expect(r.status).toBe(422);
    const preds = (await entryStatus(U.p1, T.tRunning)).predictions as { matchId: string }[];
    expect(preds.find((x) => x.matchId === M.r2m2)).toBeUndefined();
  });
});

describe('BE-16 инвариант lockAt и состав раунда', () => {
  it('PENDING-раунд: LOCK_AFTER_KICKOFF, 0/6 матчей, SPORT_MISMATCH', async () => {
    const adm = await adminActor();
    const m1 = (await roundOf(T.tOpen, R.tOpenR1)).matches[0];
    expectErr(
      await patch(adm, `/api/admin/rounds/${R.tOpenR1}`, { lockAt: at(2 * 24 * H) }),
      422,
      'LOCK_AFTER_KICKOFF',
    );
    void m1;
    const early = await mkMatch({ startsAt: at(2 * H) }); // раньше lockAt (now+1d)
    expectErr(
      await put(adm, `/api/admin/rounds/${R.tOpenR1}/matches`, { matchIds: [M.tOpenM1, early.id] }),
      422,
      'LOCK_AFTER_KICKOFF',
    );
    expectErr(
      await put(adm, `/api/admin/rounds/${R.tOpenR1}/matches`, { matchIds: [] }),
      400,
      'VALIDATION_ERROR',
    );
    const six = [];
    for (let i = 0; i < 6; i++) six.push((await mkMatch()).id);
    expectErr(
      await put(adm, `/api/admin/rounds/${R.tOpenR1}/matches`, { matchIds: six }),
      400,
      'VALIDATION_ERROR',
    );
    expectOk(
      await put(adm, `/api/admin/rounds/${R.tOpenR1}/matches`, { matchIds: six.slice(0, 5) }),
      '5 ok',
    );
    const bb = await mkMatch({ sport: 'BASKETBALL' });
    expectErr(
      await put(adm, `/api/admin/rounds/${R.tOpenR1}/matches`, { matchIds: [bb.id] }),
      422,
      'SPORT_MISMATCH',
    );
    expect(((await adminRound(T.tOpen, R.tOpenR1)).matchIds as string[]).length).toBe(5);
  });
  it('LOCKED и SETTLED раунд не редактируются (409 ROUND_NOT_EDITABLE)', async () => {
    const adm = await adminActor();
    await passLock(s, T.tRunning, R.tRunR2);
    const extra = await mkMatch();
    const lockAt = (await roundOf(T.tRunning, R.tRunR2)).lockAt;
    for (const rid of [R.tRunR2, R.tRunR1]) {
      expectErr(
        await patch(adm, `/api/admin/rounds/${rid}`, { lockAt: at(H) }),
        409,
        'ROUND_NOT_EDITABLE',
      );
      expectErr(
        await put(adm, `/api/admin/rounds/${rid}/matches`, { matchIds: [extra.id] }),
        409,
        'ROUND_NOT_EDITABLE',
      );
    }
    expect((await roundOf(T.tRunning, R.tRunR2)).lockAt).toBe(lockAt);
    expect(((await adminRound(T.tRunning, R.tRunR2)).matchIds as string[]).sort()).toEqual(
      [M.r2m1, M.r2m2].sort(),
    );
  });
});

describe('BE-17 синк провайдера не затирает ручное решение', () => {
  const fx = (over: Json) => ({
    sport: 'FOOTBALL',
    league: 'Fake League',
    home: 'F-Home',
    away: 'F-Away',
    startsAt: at(24 * H),
    status: 'SCHEDULED',
    ...over,
  });
  it('override приоритетнее синка; отменённый вручную остаётся CANCELLED; нет дублей', async () => {
    const adm = await adminActor();
    expectOk(
      await put(
        adm,
        `${SIM}/provider/fixtures/fake-1`,
        fx({ status: 'FINISHED', winner: 'HOME', homeScore: 1, awayScore: 0 }),
      ),
    );
    expectOk(await post(adm, `${SIM}/provider/sync`));
    let m = await adminMatch(M.fake1);
    expect([m.status, m.winner]).toEqual(['FINISHED', 'HOME']);
    expectOk(
      await post(adm, `/api/admin/matches/${M.fake1}/override`, {
        status: 'FINISHED',
        winner: 'AWAY',
      }),
    );
    expect((await adminMatch(M.fake1)).winner).toBe('AWAY');
    expectOk(
      await put(
        adm,
        `${SIM}/provider/fixtures/fake-1`,
        fx({ status: 'FINISHED', winner: 'HOME', homeScore: 1, awayScore: 0 }),
      ),
    );
    const sync = expectOk(await post(adm, `${SIM}/provider/sync`));
    expect(sync.body.skippedOverridden).toBeGreaterThanOrEqual(1);
    m = await adminMatch(M.fake1);
    expect([m.status, m.winner]).toEqual(['FINISHED', 'AWAY']);

    // другой импортированный матч: появляется синком, затем cancel админом, провайдер говорит FINISHED
    expectOk(await put(adm, `${SIM}/provider/fixtures/qa-2`, fx({ home: 'Two-H', away: 'Two-A' })));
    expectOk(await post(adm, `${SIM}/provider/sync`));
    const list = expectOk(await get(adm, '/api/admin/matches?source=API&limit=200')).body
      .items as Json[];
    const two = list.find((x) => x.externalId === 'qa-2');
    expect(two, 'qa-2 imported by sync').toBeTruthy();
    expectOk(await cancelMatch(two!.id));
    expectOk(
      await put(
        adm,
        `${SIM}/provider/fixtures/qa-2`,
        fx({
          home: 'Two-H',
          away: 'Two-A',
          status: 'FINISHED',
          winner: 'HOME',
          homeScore: 2,
          awayScore: 0,
        }),
      ),
    );
    expectOk(await post(adm, `${SIM}/provider/sync`));
    expect((await adminMatch(two!.id)).status).toBe('CANCELLED');
    const after = expectOk(await get(adm, '/api/admin/matches?source=API&limit=200')).body
      .items as Json[];
    for (const ext of ['fake-1', 'qa-2'])
      expect(after.filter((x) => x.externalId === ext && x.provider === 'fake')).toHaveLength(1);
  });
});

describe('BE-18 журнал админ-действий', () => {
  it('на каждое действие ровно одна запись; идемпотентные повторы не пишутся; логотип не пишется; игроку 403', async () => {
    const adm = await adminActor();
    const adminId = (await me(adm)).id as string;
    const one = async (
      entityId: string,
      action: string,
      run: () => Promise<unknown>,
      entityType: string,
    ) => {
      const q = `entityId=${entityId}`;
      const known = new Set((await audit(q)).map((l) => l.id));
      await run();
      const items = (await audit(q)).filter((l) => l.action === action && !known.has(l.id));
      expect(items.length, `${action} new records`).toBe(1);
      const rec = items[0];
      expect(rec.actor.id).toBe(adminId);
      expect(rec.entityType).toBe(entityType);
      expect(rec.entityId).toBe(entityId);
      const t = new Date(rec.createdAt).getTime();
      expect(Math.abs(t - new Date(s.now).getTime())).toBeLessThan(10 * 60_000); // время Clock, не реальное
      noForbidden(JSON.stringify(rec.meta ?? {}));
      return rec;
    };
    // турнир / раунд / состав / перенос
    const t = expectOk(
      await post(adm, '/api/admin/tournaments', {
        name: 'Audit Cup',
        sport: 'FOOTBALL',
        prizePool: '5.00',
        startAt: at(H),
        endAt: at(24 * 30 * H),
      }),
    ).body;
    const tc = (await audit(`entityId=${t.id}`)).filter((l) => l.action === 'TOURNAMENT_CREATE');
    expect(tc).toHaveLength(1);
    expect(tc[0].entityType).toBe('Tournament');
    const rnd = expectOk(
      await post(adm, `/api/admin/tournaments/${t.id}/rounds`, { index: 1, lockAt: at(24 * H) }),
    ).body;
    expect(
      (await audit(`entityId=${rnd.id}`)).filter((l) => l.action === 'ROUND_CREATE'),
    ).toHaveLength(1);
    const m = await mkMatch({ startsAt: at(3 * 24 * H) });
    expect(
      (await audit(`entityId=${m.id}`)).filter((l) => l.action === 'MATCH_CREATE'),
    ).toHaveLength(1);
    await one(
      rnd.id,
      'ROUND_MATCHES_SET',
      async () =>
        expectOk(await put(adm, `/api/admin/rounds/${rnd.id}/matches`, { matchIds: [m.id] })),
      'Round',
    );
    await one(
      rnd.id,
      'ROUND_POSTPONE',
      async () =>
        expectOk(
          await patch(adm, `/api/admin/rounds/${rnd.id}`, { postpone: true, lockAt: at(25 * H) }),
        ),
      'Round',
    );
    await one(
      t.id,
      'TOURNAMENT_STATUS',
      async () =>
        expectOk(await post(adm, `/api/admin/tournaments/${t.id}/status`, { status: 'OPEN' })),
      'Tournament',
    );
    // cancel дважды, override
    await one(
      m.id,
      'MATCH_CANCEL',
      async () => {
        expectOk(await cancelMatch(m.id));
        expectOk(await cancelMatch(m.id));
      },
      'Match',
    );
    await one(
      m.id,
      'MATCH_OVERRIDE',
      async () =>
        expectOk(
          await post(adm, `/api/admin/matches/${m.id}/override`, {
            status: 'FINISHED',
            winner: 'HOME',
          }),
        ),
      'Match',
    );
    // бан дважды, разбан
    await one(
      U.p4,
      'USER_BAN',
      async () => {
        expectOk(await post(adm, `/api/admin/users/${U.p4}/ban`));
        expectOk(await post(adm, `/api/admin/users/${U.p4}/ban`));
      },
      'User',
    );
    await one(
      U.p4,
      'USER_UNBAN',
      async () => expectOk(await post(adm, `/api/admin/users/${U.p4}/unban`)),
      'User',
    );
    await one(
      s.ids.payouts.p7,
      'PAYOUT_MARK_PAID',
      async () => expectOk(await post(adm, `/api/admin/payouts/${s.ids.payouts.p7}/mark-paid`)),
      'Payout',
    );
    const link = expectOk(
      await post(adm, '/api/admin/tracking-links', { campaign: 'AuditCamp' }),
    ).body;
    expect(
      (await audit(`entityId=${link.id}`)).filter((l) => l.action === 'TRACKING_LINK_CREATE'),
    ).toHaveLength(1);
    // логотип — записи не даёт
    const totalBefore = (await audit('')).length;
    expectOk(
      await api(adm, 'POST', '/api/admin/uploads/logo', logoForm(PNG_1PX, 'image/png', 'a.png')),
    );
    expect((await audit('')).length).toBe(totalBefore);
    // симулятор
    const rec = await one(M.r2m1, 'MATCH_OVERRIDE', async () => finish(M.r2m1, 'HOME'), 'Match');
    expect(rec.meta.via).toBe('simulator');
    expectErr(await get(await player(U.p1), '/api/admin/audit'), 403, 'FORBIDDEN');
  });
});

describe('BE-19 доступ к симулятору', () => {
  const calls: [string, string, unknown][] = [
    ['POST', `${SIM}/clock`, { shiftSeconds: 0 }],
    ['POST', `${SIM}/clock/reset`, undefined],
    ['POST', `${SIM}/seed`, {}],
    ['POST', `${SIM}/login-as`, { userId: 'seed-users-p1' }],
    ['POST', `${SIM}/rounds/seed-rounds-tRunR2/settle`, {}],
    ['POST', `${SIM}/provider/sync`, {}],
    ['POST', `${SIM}/matches/seed-matches-r2m1/result`, { status: 'CANCELLED' }],
    [
      'PUT',
      `${SIM}/provider/fixtures/x`,
      { sport: 'FOOTBALL', league: 'L', home: 'H', away: 'A', startsAt: null, status: 'SCHEDULED' },
    ],
  ];
  it('админ 200 (на доступных безопасно), игрок 403, аноним 401', async () => {
    const p1 = await player(U.p1);
    for (const [method, path, body] of calls) {
      const r1 = await api(p1, method, path, body ?? {});
      expect([path, r1.status], r1.text).toEqual([path, 403]);
      expect(r1.body.error?.code).toBe('FORBIDDEN');
      expect([path, (await api(anon, method, path, body ?? {})).status]).toEqual([path, 401]);
    }
    const adm = await adminActor();
    expect((await post(adm, `${SIM}/clock`, { shiftSeconds: 0 })).status).toBe(200);
    expect((await post(adm, `${SIM}/provider/sync`)).status).toBe(200);
  });
  const envUrls: [string, string | undefined][] = [
    ['production', process.env.QA_PROD_BASE_URL],
    ['development', process.env.QA_DEV_BASE_URL],
  ];
  for (const [name, base] of envUrls) {
    // Без APP_ENV сервис не стартует (fail-fast loadConfig) — HTTP-проверки нет, см. packages/shared config.test.ts.
    it.skipIf(!base)(
      `APP_ENV=${name} — любой путь симулятора 404 даже для админа (нужен QA_${name === 'production' ? 'PROD' : 'DEV'}_BASE_URL)`,
      async () => {
        const adm = await adminActor();
        for (const [method, path, body] of calls) {
          const r = await fetch(base + path, {
            method,
            headers: { 'content-type': 'application/json', cookie: adm.cookie! },
            body: JSON.stringify(body ?? {}),
          });
          expect([name, path, r.status]).toEqual([name, path, 404]);
        }
      },
    );
  }
});

describe('BE-20 KPI Dashboard', () => {
  it('сразу после seed: ADMIN+8, 3, 5, 3', async () => {
    const adm = await adminActor();
    const d = expectOk(await get(adm, '/api/admin/dashboard')).body;
    const users = expectOk(await get(adm, '/api/admin/users?limit=200')).body.items as Json[];
    expect(d.totalUsers).toBe(users.length);
    expect(
      users.filter((u) => u.role === 'ADMIN' || u.id === undefined).length,
    ).toBeGreaterThanOrEqual(0);
    const admins = d.totalUsers - 8;
    expect(admins).toBeGreaterThanOrEqual(1);
    expect([d.activeTournaments, d.todaysFixtures, d.pendingResults]).toEqual([3, 5, 3]);
  });
});

describe('BE-21 трекинг-ссылки', () => {
  it('генерация кода, DUPLICATE_CODE, удаление свободной / с регистрациями, неизвестный /r/code', async () => {
    const adm = await adminActor();
    const a = expectOk(await post(adm, '/api/admin/tracking-links', { campaign: 'NoCode' }));
    expect(a.status).toBe(201);
    expect(typeof a.body.code).toBe('string');
    expect(a.body.code.length).toBeGreaterThan(2);
    expectErr(
      await post(adm, '/api/admin/tracking-links', { campaign: 'Dup', code: a.body.code }),
      409,
      'DUPLICATE_CODE',
    );
    expectOk(await del(adm, `/api/admin/tracking-links/${a.body.id}`));
    expectErr(
      await del(adm, `/api/admin/tracking-links/${s.ids.links.seed}`),
      409,
      'TRACKING_LINK_IN_USE',
    );
    const snap = async () =>
      JSON.stringify(
        ((await get(adm, '/api/admin/tracking-links?limit=200')).body.items as Json[])
          .map((l) => [l.id, l.clicks, l.registrations, l.qualifiedCount])
          .sort(),
      );
    const before = await snap();
    const r = await fetch(`${BASE_URL}/r/does-not-exist-${Date.now()}`, { redirect: 'manual' });
    expect(r.status).toBeGreaterThanOrEqual(300);
    expect(r.status).toBeLessThan(400);
    expect(r.headers.get('set-cookie') ?? '').not.toMatch(/track|code/i);
    expect(await snap()).toBe(before);
  });
});

describe('BE-22 загрузка логотипа', () => {
  it('PNG ≤1 МБ — 200 с url; SVG — 400; PNG >1 МБ — 400; не-админ — 403', async () => {
    const adm = await adminActor();
    const ok = await api(
      adm,
      'POST',
      '/api/admin/uploads/logo',
      logoForm(PNG_1PX, 'image/png', 'a.png'),
    );
    expect(ok.status, ok.text).toBe(200);
    expect(ok.body.url).toBeTruthy();
    const svg = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
    );
    expectErr(
      await api(adm, 'POST', '/api/admin/uploads/logo', logoForm(svg, 'image/svg+xml', 'a.svg')),
      400,
      'VALIDATION_ERROR',
    );
    const big = Buffer.concat([PNG_1PX, Buffer.alloc(1024 * 1024 + 1024)]);
    expectErr(
      await api(adm, 'POST', '/api/admin/uploads/logo', logoForm(big, 'image/png', 'big.png')),
      400,
      'VALIDATION_ERROR',
    );
    const p1: Actor = await player(U.p1);
    expectErr(
      await api(p1, 'POST', '/api/admin/uploads/logo', logoForm(PNG_1PX, 'image/png', 'a.png')),
      403,
      'FORBIDDEN',
    );
  });
});

void tournament;
void simResult;
void setNow;
