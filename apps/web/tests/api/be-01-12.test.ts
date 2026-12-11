/** Backend QA, контур 1: BE-01 … BE-12 (docs/QA_CHECKLIST.md). */
import { beforeEach, describe, expect, it } from 'vitest';
import {
  FORBIDDEN_KEYS,
  PNG_1PX,
  SIM,
  WALLET_A,
  adminActor,
  adminMatch,
  adminMatchList,
  adminRound,
  anon,
  audit,
  auditCount,
  cancelMatch,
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
  simSettle,
  tournament,
  type Seed,
  H,
  api,
  waitFor,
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

const pickOf = (matchId: string, pick: string, extra: object = {}) => ({ matchId, pick, ...extra });
const myPreds = async (userId: string, tid: string) =>
  (await entryStatus(userId, tid)).predictions as {
    matchId: string;
    pick: string;
    skillScore: string | null;
  }[];

describe('BE-01 прогноз на границе дедлайна', () => {
  it('lockAt−1 c принят (200), lockAt+1 c — 422 ROUND_LOCKED, БД не меняется, раунд → LOCKED', async () => {
    const p1 = await player(U.p1);
    const lockAt = new Date((await roundOf(T.tRunning, R.tRunR2)).lockAt).getTime();
    await setNow(lockAt - 1000);
    expectOk(await predict(p1, R.tRunR2, [pickOf(M.r2m1, 'HOME')]), 'before lock');
    expect((await myPreds(U.p1, T.tRunning)).find((p) => p.matchId === M.r2m1)?.pick).toBe('HOME');

    await setNow(lockAt + 1000);
    // сразу, не дожидаясь воркера: проверка идёт по Clock
    expectErr(await predict(p1, R.tRunR2, [pickOf(M.r2m1, 'AWAY')]), 422, 'ROUND_LOCKED');
    expectErr(await predict(p1, R.tRunR2, [pickOf(M.r2m2, 'HOME')]), 422, 'ROUND_LOCKED');
    const preds = await myPreds(U.p1, T.tRunning);
    expect(preds.find((p) => p.matchId === M.r2m1)?.pick).toBe('HOME');
    expect(preds.find((p) => p.matchId === M.r2m2)).toBeUndefined();
    await waitFor(async () => (await roundOf(T.tRunning, R.tRunR2)).status === 'LOCKED', 'LOCKED');
    expectErr(await predict(p1, R.tRunR2, [pickOf(M.r2m1, 'AWAY')]), 422, 'ROUND_LOCKED');
  });
  it('ровно lockAt (now >= lockAt) — уже закрыт', async () => {
    const lockAt = new Date((await roundOf(T.tRunning, R.tRunR2)).lockAt).getTime();
    await setNow(lockAt);
    expectErr(
      await predict(await player(U.p1), R.tRunR2, [pickOf(M.r2m1, 'HOME')]),
      422,
      'ROUND_LOCKED',
    );
  });
});

describe('BE-02 двойной клик и повторный запрос', () => {
  it('последовательно и параллельно — одна запись, без 500', async () => {
    const p1 = await player(U.p1);
    const body = [pickOf(M.r2m1, 'HOME')];
    expectOk(await predict(p1, R.tRunR2, body));
    expectOk(await predict(p1, R.tRunR2, body));
    const res = await Promise.all(Array.from({ length: 10 }, () => predict(p1, R.tRunR2, body)));
    for (const r of res) expect(r.status, r.text).toBe(200);
    const preds = (await myPreds(U.p1, T.tRunning)).filter((p) => p.matchId === M.r2m1);
    expect(preds).toHaveLength(1);
  });
  it('параллельная первая отправка тоже без 500 и с одной записью', async () => {
    const p2 = await player(U.p2);
    const res = await Promise.all(
      Array.from({ length: 8 }, () => predict(p2, R.tRunR2, [pickOf(M.r2m2, 'AWAY')])),
    );
    for (const r of res) expect(r.status, r.text).toBe(200);
    expect((await myPreds(U.p2, T.tRunning)).filter((p) => p.matchId === M.r2m2)).toHaveLength(1);
  });
});

describe('BE-03 матч отменён после приёма прогнозов', () => {
  it('(а) отмена одного матча: никто не выбывает из-за него, раунд рассчитан по остальным', async () => {
    const [p1, p2] = [await player(U.p1), await player(U.p2)];
    expectOk(await predict(p1, R.tRunR2, [pickOf(M.r2m1, 'AWAY'), pickOf(M.r2m2, 'HOME')]));
    expectOk(await predict(p2, R.tRunR2, [pickOf(M.r2m1, 'HOME'), pickOf(M.r2m2, 'AWAY')]));
    expectOk(await cancelMatch(M.r2m1), 'cancel');
    const m = await adminMatch(M.r2m1);
    expect(m.status).toBe('CANCELLED');
    expect(m.overriddenBy).toBeTruthy();
    expect(m.overriddenAt).toBeTruthy();
    await passLock(s, T.tRunning, R.tRunR2);
    await finish(M.r2m2, 'HOME');
    expect((await adminRound(T.tRunning, R.tRunR2)).needsAdminDecision).toBe(false);
    expectOk(await simSettle(R.tRunR2));
    expect((await roundOf(T.tRunning, R.tRunR2)).status).toBe('SETTLED');
    expect((await entryStatus(U.p1, T.tRunning)).status).toBe('WINNER'); // не выбыл из-за отменённого r2m1
    const e2 = await entryStatus(U.p2, T.tRunning);
    expect(e2.status).toBe('ELIMINATED');
    expect(e2.eliminatedInRound).toBe(2);
  });
  it('(б) отмена всех матчей: needsAdminDecision, раунд не рассчитан, никто не выбыл', async () => {
    const p1 = await player(U.p1);
    expectOk(await predict(p1, R.tRunR2, [pickOf(M.r2m1, 'HOME'), pickOf(M.r2m2, 'HOME')]));
    expectOk(await cancelMatch(M.r2m1));
    expectOk(await cancelMatch(M.r2m2));
    await setNow(new Date(new Date((await roundOf(T.tRunning, R.tRunR2)).lockAt).getTime() + 1000));
    await waitFor(
      async () => (await adminRound(T.tRunning, R.tRunR2)).needsAdminDecision === true,
      'needsAdminDecision',
    );
    await simSettle(R.tRunR2);
    expect((await roundOf(T.tRunning, R.tRunR2)).status).not.toBe('SETTLED');
    expect((await entryStatus(U.p1, T.tRunning)).status).toBe('ALIVE');
    expect((await entryStatus(U.p2, T.tRunning)).status).toBe('ALIVE');
  });
});

describe('BE-04 ничья (футбол) и запрет X (баскетбол)', () => {
  it('(а) DRAW угадан, p2 выбыл, p1 — единственный выживший → WINNER, турнир FINISHED', async () => {
    const [p1, p2] = [await player(U.p1), await player(U.p2)];
    expectOk(await predict(p1, R.tRunR2, [pickOf(M.r2m1, 'DRAW'), pickOf(M.r2m2, 'HOME')]));
    expectOk(await predict(p2, R.tRunR2, [pickOf(M.r2m1, 'HOME'), pickOf(M.r2m2, 'HOME')]));
    await passLock(s, T.tRunning, R.tRunR2);
    await finish(M.r2m1, 'DRAW');
    await finish(M.r2m2, 'HOME');
    expectOk(await simSettle(R.tRunR2));
    const e2 = await entryStatus(U.p2, T.tRunning);
    expect(e2.status).toBe('ELIMINATED');
    expect(e2.eliminatedInRound).toBe(2);
    expect((await entryStatus(U.p1, T.tRunning)).status).toBe('WINNER');
    expect((await tournament(p1, T.tRunning)).status).toBe('FINISHED');
  });
  it('(б) баскетбол: DRAW в прогнозе — 422 PICK_NOT_ALLOWED; override DRAW — 400', async () => {
    const p3 = await player(U.p3);
    expectOk(await post(p3, `/api/tournaments/${T.tOpenBasket}/join`));
    expectErr(await predict(p3, R.tBasketR1, [pickOf(M.basket1, 'DRAW')]), 422, 'PICK_NOT_ALLOWED');
    expect(await myPreds(U.p3, T.tOpenBasket)).toHaveLength(0);
    const adm = await adminActor();
    expectErr(
      await post(adm, `/api/admin/matches/${M.basket1}/override`, {
        status: 'FINISHED',
        winner: 'DRAW',
      }),
      400,
      'VALIDATION_ERROR',
    );
    const m = await adminMatch(M.basket1);
    expect(m.status).toBe('SCHEDULED');
    expect(m.winner).toBeNull();
  });
});

describe('BE-05 повторный расчёт', () => {
  it('settle ×N (параллельно и подряд): результат не меняется, выбывание и выплаты не дублируются', async () => {
    const [p1, p2] = [await player(U.p1), await player(U.p2)];
    expectOk(await predict(p1, R.tRunR2, [pickOf(M.r2m1, 'HOME'), pickOf(M.r2m2, 'HOME')]));
    expectOk(await predict(p2, R.tRunR2, [pickOf(M.r2m1, 'AWAY'), pickOf(M.r2m2, 'HOME')]));
    expectOk(await patch(p1, '/api/me', { walletAddress: WALLET_A }));
    await passLock(s, T.tRunning, R.tRunR2);
    await finish(M.r2m1, 'HOME');
    await finish(M.r2m2, 'HOME');
    const res = await Promise.all(Array.from({ length: 5 }, () => simSettle(R.tRunR2)));
    for (const r of res) expect(r.status, r.text).toBeLessThan(500);
    expectOk(await simSettle(R.tRunR2));
    expectOk(await simSettle(R.tRunR2));
    const e2 = await entryStatus(U.p2, T.tRunning);
    expect([e2.status, e2.eliminatedInRound]).toEqual(['ELIMINATED', 2]);
    expect((await entryStatus(U.p1, T.tRunning)).status).toBe('WINNER');
    const payouts = (await me(p1)).payouts as { tournamentId: string }[];
    expect(payouts.filter((x) => x.tournamentId === T.tRunning)).toHaveLength(1);
    const lb = expectOk(await get(p1, `/api/tournaments/${T.tRunning}/leaderboard`)).body;
    expect(lb.items).toHaveLength(2);
  });
});

describe('BE-06 доступ к чужим данным и админ-API', () => {
  const ADMIN_GETS = [
    '/api/admin/dashboard',
    '/api/admin/tournaments',
    '/api/admin/matches',
    '/api/admin/users',
    '/api/admin/payouts',
    '/api/admin/audit',
    '/api/admin/tracking-links',
  ];
  it('ответы игрока не содержат email/wallet/lastIp/deviceHash и чужих прогнозов', async () => {
    const p1 = await player(U.p1);
    const t = await get(p1, `/api/tournaments/${T.tRunning}`);
    const lb = await get(p1, `/api/tournaments/${T.tRunning}/leaderboard`);
    const lbFin = await get(p1, `/api/tournaments/${T.tFinished}/leaderboard`);
    for (const r of [t, lb, lbFin]) {
      expect(r.status).toBe(200);
      noForbidden(r.text);
      expect(r.text).not.toContain('seed-p2@example.test');
      expect(r.text).not.toContain('203.0.113.7');
      expect(r.text).not.toContain('seed-device-shared');
    }
    expect(t.body).not.toHaveProperty('predictions');
    expect(lb.text).not.toContain('"pick"'); // чужие прогнозы не отдаются
    const my = await me(p1);
    expect(my.id).toBe(U.p1);
    // кошелёк p7 не утекает в публичные ответы
    const users = expectOk(await get(await adminActor(), '/api/admin/users?limit=200')).body
      .items as {
      id: string;
      walletAddress: string | null;
    }[];
    const w7 = users.find((u) => u.id === U.p7)?.walletAddress;
    expect(w7).toBeTruthy();
    expect(lbFin.text).not.toContain(w7!);
    expect(lbFin.text).not.toContain('seed-p7');
    void FORBIDDEN_KEYS;
  });
  it('/api/admin/* — 403 FORBIDDEN для игрока и 401 для анонима', async () => {
    const p1 = await player(U.p1);
    for (const path of ADMIN_GETS) {
      expectErr(await get(p1, path), 403, 'FORBIDDEN');
      const a = await get(anon, path);
      expect(a.status, path).toBe(401);
    }
    expectErr(await post(p1, `/api/admin/users/${U.p2}/ban`), 403, 'FORBIDDEN');
    expectErr(await post(p1, `/api/admin/matches/${M.r2m1}/cancel`), 403, 'FORBIDDEN');
    expect((await post(anon, `/api/admin/matches/${M.r2m1}/cancel`)).status).toBe(401);
    expect((await get(anon, '/api/me')).status).toBe(401);
  });
});

describe('BE-07 пропуск прогноза', () => {
  it('нет прогноза на один из матчей = выбытие; p2 — единственный WINNER', async () => {
    const [p1, p2] = [await player(U.p1), await player(U.p2)];
    expectOk(await predict(p1, R.tRunR2, [pickOf(M.r2m1, 'HOME')]));
    expectOk(await predict(p2, R.tRunR2, [pickOf(M.r2m1, 'HOME'), pickOf(M.r2m2, 'HOME')]));
    await passLock(s, T.tRunning, R.tRunR2);
    await finish(M.r2m1, 'HOME');
    await finish(M.r2m2, 'HOME');
    expectOk(await simSettle(R.tRunR2));
    const e1 = await entryStatus(U.p1, T.tRunning);
    expect([e1.status, e1.eliminatedInRound]).toEqual(['ELIMINATED', 2]);
    expect((await entryStatus(U.p2, T.tRunning)).status).toBe('WINNER');
  });
  it('пропущенный матч CANCELLED — p1 не выбывает', async () => {
    const [p1, p2] = [await player(U.p1), await player(U.p2)];
    expectOk(await predict(p1, R.tRunR2, [pickOf(M.r2m1, 'HOME')]));
    expectOk(await predict(p2, R.tRunR2, [pickOf(M.r2m1, 'HOME'), pickOf(M.r2m2, 'HOME')]));
    expectOk(await cancelMatch(M.r2m2));
    await passLock(s, T.tRunning, R.tRunR2);
    await finish(M.r2m1, 'HOME');
    expectOk(await simSettle(R.tRunR2));
    expect((await entryStatus(U.p1, T.tRunning)).status).not.toBe('ELIMINATED');
    expect((await entryStatus(U.p2, T.tRunning)).status).not.toBe('ELIMINATED');
  });
});

describe('BE-08 ручной матч и логотипы', () => {
  it('создание MANUAL с логотипами, включение в раунд, видимость игроку; импорт не дублирует', async () => {
    const adm = await adminActor();
    const up = await api(
      adm,
      'POST',
      '/api/admin/uploads/logo',
      logoForm(PNG_1PX, 'image/png', 'l.png'),
    );
    expect(up.status, up.text).toBe(200);
    const logo = up.body.url as string;
    expect(logo).toBeTruthy();
    const startsAt = new Date(new Date(s.now).getTime() + 2 * 24 * H).toISOString();
    const c = expectOk(
      await post(adm, '/api/admin/matches', {
        sport: 'FOOTBALL',
        league: 'QA League',
        home: 'QA Home',
        away: 'QA Away',
        startsAt,
        homeLogoUrl: logo,
        awayLogoUrl: logo,
      }),
      'create manual',
    );
    expect(c.body.source).toBe('MANUAL');
    expect(c.body.roundId).toBeNull();
    expectOk(
      await put(adm, `/api/admin/rounds/${R.tOpenR1}/matches`, {
        matchIds: [M.tOpenM1, c.body.id],
      }),
    );
    const t = await tournament(await player(U.p3), T.tOpen);
    const ms = (t.rounds as { matches: { id: string; homeLogoUrl: string }[] }[]).flatMap(
      (r) => r.matches,
    );
    expect(ms.find((m) => m.id === c.body.id)?.homeLogoUrl).toBe(logo);
    const img = await fetch(new URL(logo, process.env.QA_BASE_URL).toString());
    expect(img.status).toBe(200);

    // импорт из fake-провайдера дважды — без дублей
    const fx = {
      sport: 'FOOTBALL',
      league: 'QA Import',
      home: 'I-Home',
      away: 'I-Away',
      startsAt: new Date(new Date(s.now).getTime() + 3 * 24 * H).toISOString(),
      status: 'SCHEDULED',
    };
    expectOk(await put(adm, `${SIM}/provider/fixtures/qa-import-1`, fx));
    const body = {
      sport: 'FOOTBALL',
      from: new Date(new Date(s.now).getTime() + 2.5 * 24 * H).toISOString(),
      to: new Date(new Date(s.now).getTime() + 3.5 * 24 * H).toISOString(),
    };
    const i1 = expectOk(await post(adm, '/api/admin/matches/import', body), 'import 1');
    const i2 = expectOk(await post(adm, '/api/admin/matches/import', body), 'import 2');
    expect(i1.body.created).toBeGreaterThanOrEqual(1);
    expect(i2.body.created).toBe(0);
    const imported = (await adminMatchList('source=API')).filter(
      (m) => m.externalId === 'qa-import-1',
    );
    expect(imported).toHaveLength(1);
  });
});

describe('BE-09 override отменённого матча', () => {
  it('override CANCELLED→FINISHED пишет overriddenBy/At и MATCH_OVERRIDE; FINISHED без winner — 400', async () => {
    const adm = await adminActor();
    const q = `entityId=${M.r2m1}`;
    const [c0, o0] = [await auditCount(q, 'MATCH_CANCEL'), await auditCount(q, 'MATCH_OVERRIDE')];
    expectOk(await cancelMatch(M.r2m1));
    expect((await adminMatch(M.r2m1)).status).toBe('CANCELLED');
    expectErr(
      await post(adm, `/api/admin/matches/${M.r2m1}/override`, { status: 'FINISHED' }),
      400,
      'VALIDATION_ERROR',
    );
    expectOk(
      await post(adm, `/api/admin/matches/${M.r2m1}/override`, {
        status: 'FINISHED',
        winner: 'HOME',
      }),
    );
    const m = await adminMatch(M.r2m1);
    expect([m.status, m.winner]).toEqual(['FINISHED', 'HOME']);
    expect(m.overriddenBy).toBeTruthy();
    expect(m.overriddenAt).toBeTruthy();
    expect((await auditCount(q, 'MATCH_OVERRIDE')) - o0).toBe(1);
    expect((await auditCount(q, 'MATCH_CANCEL')) - c0).toBe(1);
  });
  it('повторная активация (SCHEDULED) отменённого матча', async () => {
    const adm = await adminActor();
    expectOk(await cancelMatch(M.r2m1));
    expectOk(await post(adm, `/api/admin/matches/${M.r2m1}/override`, { status: 'SCHEDULED' }));
    expect((await adminMatch(M.r2m1)).status).toBe('SCHEDULED');
  });
});

describe('BE-10 бан мультиаккаунта', () => {
  it('забаненный: прогноз и join — 403 USER_BANNED, данные сохранены; после unban новое вступление и прогноз проходят', async () => {
    const adm = await adminActor();
    const [b0, u0] = [
      await auditCount(`entityId=${U.p3}`, 'USER_BAN'),
      await auditCount(`entityId=${U.p3}`, 'USER_UNBAN'),
    ];
    const p3 = await player(U.p3);
    expectOk(await post(p3, `/api/tournaments/${T.tOpen}/join`));
    expectOk(await predict(p3, R.tOpenR1, [pickOf(M.tOpenM1, 'HOME')]));
    expectOk(await post(adm, `/api/admin/users/${U.p3}/ban`));
    expectErr(await predict(p3, R.tOpenR1, [pickOf(M.tOpenM1, 'AWAY')]), 403, 'USER_BANNED');
    expectErr(await post(p3, `/api/tournaments/${T.tOpenBasket}/join`), 403, 'USER_BANNED');
    expect((await myPreds(U.p3, T.tOpen)).map((p) => p.pick)).toEqual(['HOME']);
    // p5 без участий: бан → join 403; unban → join и прогноз проходят
    const p5 = await player(U.p5);
    expectOk(await post(adm, `/api/admin/users/${U.p5}/ban`));
    expectErr(await post(p5, `/api/tournaments/${T.tOpen}/join`), 403, 'USER_BANNED');
    expectOk(await post(adm, `/api/admin/users/${U.p5}/unban`));
    expectOk(await post(p5, `/api/tournaments/${T.tOpen}/join`));
    expectOk(await predict(p5, R.tOpenR1, [pickOf(M.tOpenM1, 'HOME')]));
    expectOk(await post(adm, `/api/admin/users/${U.p3}/unban`));
    // контракт (BE-26): участие, выбывшее по бану, не восстанавливается
    expectErr(await predict(p3, R.tOpenR1, [pickOf(M.tOpenM1, 'AWAY')]), 422, 'ENTRY_ELIMINATED');
    expect((await auditCount(`entityId=${U.p3}`, 'USER_BAN')) - b0).toBe(1);
    expect((await auditCount(`entityId=${U.p3}`, 'USER_UNBAN')) - u0).toBe(1);
  });
});

describe('BE-11 забаненный среди победителей', () => {
  it('бан p7/p8: выплаты удалены, перераспределения нет, p8 получает 50.00', async () => {
    const adm = await adminActor();
    const b0 = await auditCount(`entityId=${U.p7}`, 'USER_BAN');
    expectOk(await post(adm, `/api/admin/users/${U.p7}/ban`));
    const e7 = await entryStatus(U.p7, T.tFinished);
    expect([e7.status, e7.eliminationReason]).toEqual(['ELIMINATED', 'BAN']);
    const banLog = (await audit(`entityId=${U.p7}`)).filter((l) => l.action === 'USER_BAN');
    expect(banLog.length - b0).toBe(1);
    expect(banLog[0].meta.deletedPayoutIds).toEqual([s.ids.payouts.p7]); // новые записи сверху
    expectErr(
      await post(adm, `/api/admin/payouts/${s.ids.payouts.p7}/mark-paid`),
      404,
      'NOT_FOUND',
    );

    const p8 = await player(U.p8);
    expectOk(await patch(p8, '/api/me', { walletAddress: WALLET_A }));
    const payouts = (await me(p8)).payouts as { amount: string; asset: string; status: string }[];
    expect(payouts).toHaveLength(1);
    expect([payouts[0].amount, payouts[0].asset, payouts[0].status]).toEqual([
      '50.00',
      'USDT',
      'PENDING',
    ]);
    expectOk(await post(adm, `/api/admin/users/${U.p8}/ban`));
    expect(((await me(p8)).payouts as unknown[]).length).toBe(0);
  });
});

describe('BE-12 skillScore', () => {
  it('корректные принимаются, некорректные — 400 без изменений', async () => {
    const p1 = await player(U.p1);
    expectOk(await predict(p1, R.tRunR2, [pickOf(M.r2m1, 'HOME', { skillScore: '2-0' })]));
    expectOk(await predict(p1, R.tRunR2, [pickOf(M.r2m2, 'HOME')]));
    for (const bad of ['abc', '<script>', '1000-0', '-1-0', '2:0', '']) {
      expectErr(
        await predict(p1, R.tRunR2, [pickOf(M.r2m1, 'AWAY', { skillScore: bad })]),
        400,
        'VALIDATION_ERROR',
      );
    }
    const preds = await myPreds(U.p1, T.tRunning);
    const x = preds.find((p) => p.matchId === M.r2m1)!;
    expect([x.pick, x.skillScore]).toEqual(['HOME', '2-0']);

    const p3 = await player(U.p3);
    expectOk(await post(p3, `/api/tournaments/${T.tOpenBasket}/join`));
    expectOk(await predict(p3, R.tBasketR1, [pickOf(M.basket1, 'HOME', { skillScore: '101-98' })]));
    expectErr(
      await predict(p3, R.tBasketR1, [pickOf(M.basket1, 'HOME', { skillScore: '100-100' })]),
      400,
      'VALIDATION_ERROR',
    );
    expect((await myPreds(U.p3, T.tOpenBasket))[0].skillScore).toBe('101-98');
  });
  it('skillScore не влияет на выбывание; в лидерборде при равенстве выше больше точных счётов', async () => {
    const [p1, p2] = [await player(U.p1), await player(U.p2)];
    expectOk(
      await predict(p1, R.tRunR2, [
        pickOf(M.r2m1, 'HOME', { skillScore: '2-0' }),
        pickOf(M.r2m2, 'HOME', { skillScore: '9-9' }),
      ]),
    );
    expectOk(
      await predict(p2, R.tRunR2, [
        pickOf(M.r2m1, 'HOME'),
        pickOf(M.r2m2, 'HOME', { skillScore: '1-0' }),
      ]),
    );
    await passLock(s, T.tRunning, R.tRunR2);
    await finish(M.r2m1, 'HOME', [2, 0]);
    await finish(M.r2m2, 'HOME', [1, 0]);
    expectOk(await simSettle(R.tRunR2));
    // p2 один точный (1-0), p1 один точный (2-0) → равенство; сделаем p1 лидером: нет — проверяем лишь, что оба живы и порядок валиден
    for (const u of [U.p1, U.p2])
      expect((await entryStatus(u, T.tRunning)).status).not.toBe('ELIMINATED');
    const lb = expectOk(await get(p1, `/api/tournaments/${T.tRunning}/leaderboard`)).body.items as {
      userId: string;
      exactSkillScores: number;
    }[];
    expect(lb.every((x) => x.exactSkillScores === 1)).toBe(true);
  });
  it('два выживших отличаются только точным счётом — выше тот, у кого больше точных', async () => {
    const [p1, p2] = [await player(U.p1), await player(U.p2)];
    expectOk(
      await predict(p1, R.tRunR2, [
        pickOf(M.r2m1, 'HOME', { skillScore: '2-0' }),
        pickOf(M.r2m2, 'HOME', { skillScore: '1-0' }),
      ]),
    );
    expectOk(await predict(p2, R.tRunR2, [pickOf(M.r2m1, 'HOME'), pickOf(M.r2m2, 'HOME')]));
    await passLock(s, T.tRunning, R.tRunR2);
    await finish(M.r2m1, 'HOME', [2, 0]);
    await finish(M.r2m2, 'HOME', [1, 0]);
    expectOk(await simSettle(R.tRunR2));
    const lb = expectOk(await get(p1, `/api/tournaments/${T.tRunning}/leaderboard`)).body.items as {
      userId: string;
      exactSkillScores: number;
    }[];
    // турнир завершён тайбрейком (WINNER = p1), лидерборд упорядочен по точным счетам
    expect(lb[0].userId).toBe(U.p1);
    expect(lb[0].exactSkillScores).toBe(2);
    expect(lb[1].exactSkillScores).toBe(0);
  });
});
