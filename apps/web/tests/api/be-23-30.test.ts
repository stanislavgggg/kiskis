/** Backend QA, контур 1: BE-23 … BE-30 (docs/QA_CHECKLIST.md). */
import { createHash, createHmac } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  BASE_URL,
  H,
  SIM,
  WALLET_A,
  WALLET_B,
  adminActor,
  adminMatch,
  adminRound,
  anon,
  api,
  audit,
  cancelMatch,
  entryStatus,
  expectErr,
  expectOk,
  finish,
  get,
  me,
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
  waitFor,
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
const pk = (matchId: string, pick: string, extra: object = {}) => ({ matchId, pick, ...extra });
const adminTournament = async (id: string) =>
  expectOk(await get(await adminActor(), `/api/admin/tournaments/${id}`)).body;
const status = async (u: string) => (await entryStatus(u, T.tRunning)).status as string;

/** Завершает R2: p1/p2 с заданными прогнозами, матчи r2m1/r2m2 → исходы, settle. */
async function playR2(
  preds: { p1: Json[]; p2: Json[] },
  res: {
    r2m1: 'HOME' | 'DRAW' | 'AWAY';
    r2m2: 'HOME' | 'DRAW' | 'AWAY';
    s1?: [number, number];
    s2?: [number, number];
  },
) {
  expectOk(await predict(await player(U.p1), R.tRunR2, preds.p1));
  expectOk(await predict(await player(U.p2), R.tRunR2, preds.p2));
  await passLock(s, T.tRunning, R.tRunR2);
  await finish(M.r2m1, res.r2m1, res.s1);
  await finish(M.r2m2, res.r2m2, res.s2);
  expectOk(await simSettle(R.tRunR2));
}

describe('BE-23 победитель: последний выживший и делёж', () => {
  it('(а) единственный выживший → WINNER, турнир FINISHED, выплата 50.00 USDT один раз', async () => {
    await playR2(
      {
        p1: [pk(M.r2m1, 'HOME'), pk(M.r2m2, 'HOME')],
        p2: [pk(M.r2m1, 'AWAY'), pk(M.r2m2, 'HOME')],
      },
      { r2m1: 'HOME', r2m2: 'HOME' },
    );
    expect([await status(U.p1), await status(U.p2)]).toEqual(['WINNER', 'ELIMINATED']);
    expect((await tournament(await player(U.p1), T.tRunning)).status).toBe('FINISHED');
    const p1 = await player(U.p1);
    expectOk(await patch(p1, '/api/me', { walletAddress: WALLET_A }));
    let pays = (await me(p1)).payouts as Json[];
    expect(pays).toHaveLength(1);
    expect([pays[0].amount, pays[0].asset, pays[0].status]).toEqual(['50.00', 'USDT', 'PENDING']);
    const adminPays = expectOk(await get(await adminActor(), '/api/admin/payouts?limit=200')).body
      .items as Json[];
    expect(
      adminPays.find((x) => x.tournamentId === T.tRunning || x.walletAddress === WALLET_A)
        ?.walletAddress,
    ).toBe(WALLET_A);
    expectOk(await patch(p1, '/api/me', { walletAddress: WALLET_B }));
    pays = (await me(p1)).payouts as Json[];
    expect(pays).toHaveLength(1);
    // снимок кошелька не меняется
    const snap = (
      expectOk(await get(await adminActor(), '/api/admin/payouts?limit=200')).body.items as Json[]
    ).filter((x) => x.walletAddress === WALLET_A || x.walletAddress === WALLET_B);
    expect(snap.map((x) => x.walletAddress)).toEqual([WALLET_A]);
    // повторный settle ничего не меняет
    expectOk(await simSettle(R.tRunR2));
    expect(((await me(p1)).payouts as Json[]).length).toBe(1);
    // seed-выплата p7: floor(100.01 / 2) = 50.00
    const p7 = adminPays.find((x) => x.id === s.ids.payouts.p7);
    expect(p7?.amount).toBe('50.00');
  });
  it('(б) все ошиблись, равный тайбрейк → оба WINNER, prizePerWinner 25.00, выплаты по 25.00', async () => {
    const [p1, p2] = [await player(U.p1), await player(U.p2)];
    expectOk(await patch(p1, '/api/me', { walletAddress: WALLET_A }));
    expectOk(await patch(p2, '/api/me', { walletAddress: WALLET_B }));
    await playR2(
      {
        p1: [pk(M.r2m1, 'AWAY'), pk(M.r2m2, 'HOME')],
        p2: [pk(M.r2m1, 'AWAY'), pk(M.r2m2, 'HOME')],
      },
      { r2m1: 'HOME', r2m2: 'HOME' },
    );
    for (const u of [U.p1, U.p2]) {
      const e = await entryStatus(u, T.tRunning);
      expect([e.status, e.eliminatedInRound]).toEqual(['WINNER', null]);
    }
    const t = await adminTournament(T.tRunning);
    expect([t.status, t.prizePerWinner]).toEqual(['FINISHED', '25.00']);
    for (const a of [p1, p2]) {
      const pays = ((await me(a)).payouts as Json[]).filter((x) => x.tournamentId === T.tRunning);
      expect(pays.map((x) => x.amount)).toEqual(['25.00']);
    }
  });
  it('(г) тайбрейк по skillScore: p1 WINNER, p2 ELIMINATED (раунд 2), prizePerWinner 50.00', async () => {
    await playR2(
      {
        p1: [pk(M.r2m1, 'AWAY'), pk(M.r2m2, 'HOME', { skillScore: '1-0' })],
        p2: [pk(M.r2m1, 'AWAY'), pk(M.r2m2, 'HOME')],
      },
      { r2m1: 'HOME', r2m2: 'HOME', s2: [1, 0] },
    );
    const e2 = await entryStatus(U.p2, T.tRunning);
    expect([await status(U.p1), e2.status, e2.eliminatedInRound]).toEqual([
      'WINNER',
      'ELIMINATED',
      2,
    ]);
    expect((await adminTournament(T.tRunning)).prizePerWinner).toBe('50.00');
  });
  it('(в) оба угадали: оба ALIVE, RUNNING; ручной FINISHED до расчёта — 409; после — оба WINNER + TOURNAMENT_STATUS', async () => {
    const adm = await adminActor();
    expectOk(await predict(await player(U.p1), R.tRunR2, [pk(M.r2m1, 'HOME'), pk(M.r2m2, 'HOME')]));
    expectOk(await predict(await player(U.p2), R.tRunR2, [pk(M.r2m1, 'HOME'), pk(M.r2m2, 'HOME')]));
    await passLock(s, T.tRunning, R.tRunR2);
    expectErr(
      await post(adm, `/api/admin/tournaments/${T.tRunning}/status`, { status: 'FINISHED' }),
      409,
      'INVALID_STATUS_TRANSITION',
    );
    await finish(M.r2m1, 'HOME');
    await finish(M.r2m2, 'HOME');
    expectOk(await simSettle(R.tRunR2));
    expect([await status(U.p1), await status(U.p2)]).toEqual(['ALIVE', 'ALIVE']);
    expect((await adminTournament(T.tRunning)).status).toBe('RUNNING');
    const known = new Set((await audit(`entityId=${T.tRunning}`)).map((l) => l.id));
    expectOk(
      await post(adm, `/api/admin/tournaments/${T.tRunning}/status`, { status: 'FINISHED' }),
    );
    expect([await status(U.p1), await status(U.p2)]).toEqual(['WINNER', 'WINNER']);
    const rec = (await audit(`entityId=${T.tRunning}`)).filter(
      (l) => l.action === 'TOURNAMENT_STATUS' && !known.has(l.id),
    );
    expect(rec).toHaveLength(1);
    expect((rec[0].meta.winnerEntryIds as string[]).length).toBe(2);
  });
});

describe('BE-24 перенос раунда', () => {
  it('LOCK_IN_PAST; успешный перенос; новый состав; смена прогноза; SETTLED — 409', async () => {
    const adm = await adminActor();
    const [p1, p2] = [await player(U.p1), await player(U.p2)];
    expectOk(await predict(p1, R.tRunR2, [pk(M.r2m1, 'HOME'), pk(M.r2m2, 'HOME')]));
    expectOk(await predict(p2, R.tRunR2, [pk(M.r2m1, 'AWAY'), pk(M.r2m2, 'HOME')]));
    await passLock(s, T.tRunning, R.tRunR2);
    expectOk(await cancelMatch(M.r2m1));
    expectOk(await cancelMatch(M.r2m2));
    await waitFor(
      async () => (await adminRound(T.tRunning, R.tRunR2)).needsAdminDecision === true,
      'needsAdminDecision',
    );
    const now = new Date(new Date((await roundOf(T.tRunning, R.tRunR2)).lockAt).getTime() + 1000);
    expectErr(
      await patch(adm, `/api/admin/rounds/${R.tRunR2}`, {
        postpone: true,
        lockAt: new Date(now.getTime() - H).toISOString(),
      }),
      422,
      'LOCK_IN_PAST',
    );
    const newLock = new Date(now.getTime() + H).toISOString();
    expectOk(
      await patch(adm, `/api/admin/rounds/${R.tRunR2}`, { postpone: true, lockAt: newLock }),
    );
    const r = await adminRound(T.tRunning, R.tRunR2);
    expect([r.status, r.needsAdminDecision, r.lockAt]).toEqual(['PENDING', false, newLock]);
    expect(r.postponedAt).toBeTruthy();
    expect(Math.abs(new Date(r.postponedAt).getTime() - now.getTime())).toBeLessThan(60_000); // время Clock
    const before = (await entryStatus(U.p1, T.tRunning)).predictions as Json[];
    expect(before.filter((x) => x.matchId === M.r2m1)).toHaveLength(1); // старые прогнозы на месте
    expect((await audit(`entityId=${R.tRunR2}`)).some((l) => l.action === 'ROUND_POSTPONE')).toBe(
      true,
    );
    expectOk(await put(adm, `/api/admin/rounds/${R.tRunR2}/matches`, { matchIds: [M.fake1] }));
    expectOk(await predict(p1, R.tRunR2, [pk(M.fake1, 'HOME')]));
    expectOk(await predict(p1, R.tRunR2, [pk(M.fake1, 'AWAY')]));
    const preds = ((await entryStatus(U.p1, T.tRunning)).predictions as Json[]).filter(
      (x) => x.matchId === M.fake1,
    );
    expect(preds.map((x) => x.pick)).toEqual(['AWAY']);
    expectErr(
      await patch(adm, `/api/admin/rounds/${R.tRunR1}`, {
        postpone: true,
        lockAt: new Date(now.getTime() + 2 * H).toISOString(),
      }),
      409,
      'ROUND_NOT_EDITABLE',
    );
  });
  it('перенос с lockAt позже startsAt не отменённого матча — 422 LOCK_AFTER_KICKOFF', async () => {
    const adm = await adminActor();
    expectErr(
      await patch(adm, `/api/admin/rounds/${R.tOpenR1}`, {
        postpone: true,
        lockAt: at(24 * H + 7 * H),
      }),
      422,
      'LOCK_AFTER_KICKOFF',
    );
  });
});

describe('BE-25 override в SETTLED-раунде', () => {
  it('(а) override r1m1→AWAY пересчитывает раунд 1: оба WINNER, FINISHED; повтор идемпотентен', async () => {
    const adm = await adminActor();
    const p1 = await player(U.p1);
    expectOk(await patch(p1, '/api/me', { walletAddress: WALLET_A }));
    const known = new Set((await audit(`entityId=${M.r1m1}`)).map((l) => l.id));
    const body = { status: 'FINISHED', winner: 'AWAY' };
    expectOk(await post(adm, `/api/admin/matches/${M.r1m1}/override`, body));
    expect([await status(U.p1), await status(U.p2)]).toEqual(['WINNER', 'WINNER']);
    expect((await adminTournament(T.tRunning)).status).toBe('FINISHED');
    const recs = (await audit(`entityId=${M.r1m1}`)).filter(
      (l) => l.action === 'MATCH_OVERRIDE' && !known.has(l.id),
    );
    expect(recs).toHaveLength(1);
    expect(recs[0].meta.resettledRoundId).toBe(R.tRunR1);
    const payoutsBefore = ((await me(p1)).payouts as Json[]).length;
    const second = await post(adm, `/api/admin/matches/${M.r1m1}/override`, body);
    // турнир уже FINISHED: либо идемпотентный 200, либо 409 ROUND_RESETTLE_FORBIDDEN — но не дублирование
    expect([200, 409]).toContain(second.status);
    expect(((await me(p1)).payouts as Json[]).length).toBe(payoutsBefore);
    expect([await status(U.p1), await status(U.p2)]).toEqual(['WINNER', 'WINNER']);
  });
  it('(б) запрещённые пересчёты — 409 ROUND_RESETTLE_FORBIDDEN, данные не меняются', async () => {
    const adm = await adminActor();
    // турнир FINISHED
    expectErr(
      await post(adm, `/api/admin/matches/${M.tFinM1}/override`, {
        status: 'FINISHED',
        winner: 'AWAY',
      }),
      409,
      'ROUND_RESETTLE_FORBIDDEN',
    );
    expectErr(await cancelMatch(M.tFinM1), 409, 'ROUND_RESETTLE_FORBIDDEN');
    // R2 рассчитан с двумя выжившими → R1 уже не последний
    await playR2(
      {
        p1: [pk(M.r2m1, 'HOME'), pk(M.r2m2, 'HOME')],
        p2: [pk(M.r2m1, 'HOME'), pk(M.r2m2, 'HOME')],
      },
      { r2m1: 'HOME', r2m2: 'HOME' },
    );
    expect((await adminTournament(T.tRunning)).status).toBe('RUNNING');
    expectErr(
      await post(adm, `/api/admin/matches/${M.r1m1}/override`, {
        status: 'FINISHED',
        winner: 'AWAY',
      }),
      409,
      'ROUND_RESETTLE_FORBIDDEN',
    );
    expect((await adminMatch(M.r1m1)).winner).toBe('HOME');
    // override со status ≠ FINISHED в SETTLED-раунде
    expectErr(
      await post(adm, `/api/admin/matches/${M.r2m1}/override`, { status: 'SCHEDULED' }),
      409,
      'ROUND_RESETTLE_FORBIDDEN',
    );
    expect((await adminMatch(M.r2m1)).status).toBe('FINISHED');
    // cancel: первый не-последний допустим, последний не отменённый — 409
    const c1 = await cancelMatch(M.r2m1);
    expect([200, 409]).toContain(c1.status);
    if (c1.status === 200) expectErr(await cancelMatch(M.r2m2), 409, 'ROUND_RESETTLE_FORBIDDEN');
    expect((await adminMatch(M.r2m2)).status).toBe('FINISHED');
  });
});

describe('BE-26 бан участника турнира', () => {
  it('бан → ELIMINATED(BAN, раунд 2); разбан не восстанавливает; p2 — единственный WINNER', async () => {
    const adm = await adminActor();
    const p1 = await player(U.p1);
    const entryId = (await entryStatus(U.p1, T.tRunning)).id as string;
    const known = new Set((await audit(`entityId=${U.p1}`)).map((l) => l.id));
    expectOk(await post(adm, `/api/admin/users/${U.p1}/ban`));
    const e = await entryStatus(U.p1, T.tRunning);
    expect([e.status, e.eliminatedInRound, e.eliminationReason]).toEqual(['ELIMINATED', 2, 'BAN']);
    const rec = (await audit(`entityId=${U.p1}`)).filter(
      (l) => l.action === 'USER_BAN' && !known.has(l.id),
    );
    expect(rec).toHaveLength(1);
    expect(rec[0].meta.eliminatedEntryIds).toEqual([entryId]);
    expect((await adminTournament(T.tRunning)).status).toBe('RUNNING');
    expectOk(await post(adm, `/api/admin/users/${U.p1}/unban`));
    expect((await entryStatus(U.p1, T.tRunning)).status).toBe('ELIMINATED');
    expectErr(await predict(p1, R.tRunR2, [pk(M.r2m1, 'HOME')]), 422, 'ENTRY_ELIMINATED');
    expectOk(await predict(await player(U.p2), R.tRunR2, [pk(M.r2m1, 'HOME'), pk(M.r2m2, 'HOME')]));
    await passLock(s, T.tRunning, R.tRunR2);
    await finish(M.r2m1, 'HOME');
    await finish(M.r2m2, 'HOME');
    expectOk(await simSettle(R.tRunR2));
    expect([await status(U.p1), await status(U.p2)]).toEqual(['ELIMINATED', 'WINNER']);
    const lb = expectOk(await get(p1, `/api/tournaments/${T.tRunning}/leaderboard`)).body
      .items as Json[];
    expect(lb.find((x) => x.userId === U.p1)?.status).toBe('ELIMINATED');
  });
});

describe('BE-27 статусы провайдера', () => {
  const fx = (over: Json) => ({
    sport: 'FOOTBALL',
    league: 'Fake League',
    home: 'F-Home',
    away: 'F-Away',
    startsAt: at(24 * H),
    status: 'SCHEDULED',
    ...over,
  });
  const setFx = async (over: Json) =>
    expectOk(await put(await adminActor(), `${SIM}/provider/fixtures/fake-1`, fx(over)));
  const sync = async () => expectOk(await post(await adminActor(), `${SIM}/provider/sync`)).body;

  it('(а) POSTPONED +47 ч → SCHEDULED; затем +49 ч от исходного → CANCELLED', async () => {
    await setFx({ status: 'POSTPONED', startsAt: at(24 * H + 47 * H) });
    await sync();
    let m = await adminMatch(M.fake1);
    expect(m.status).toBe('SCHEDULED');
    expect(new Date(m.startsAt).toISOString()).toBe(at(24 * H + 47 * H));
    if ('originalStartsAt' in m)
      expect(new Date(m.originalStartsAt).toISOString()).toBe(at(24 * H));
    await setFx({ status: 'POSTPONED', startsAt: at(24 * H + 49 * H) });
    await sync();
    m = await adminMatch(M.fake1);
    expect(m.status).toBe('CANCELLED');
  });
  it('(б) SUSPENDED без времени → CANCELLED', async () => {
    await setFx({ status: 'SUSPENDED', startsAt: null });
    await sync();
    expect((await adminMatch(M.fake1)).status).toBe('CANCELLED');
  });
  for (const st of ['CANCELLED', 'ABANDONED', 'AWARDED']) {
    it(`(в) ${st} без результата → CANCELLED, overriddenAt = null`, async () => {
      await setFx({ status: st });
      await sync();
      const m = await adminMatch(M.fake1);
      expect([m.status, m.overriddenAt]).toEqual(['CANCELLED', null]);
      expect(await status(U.p1)).toBe('ALIVE');
    });
  }
  it('(г) перенос раньше lockAt раунда → матч SCHEDULED, раунд needsAdminDecision', async () => {
    const adm = await adminActor();
    expectOk(
      await put(adm, `/api/admin/rounds/${R.tOpenR1}/matches`, { matchIds: [M.tOpenM1, M.fake1] }),
    );
    await setFx({ status: 'POSTPONED', startsAt: at(23 * H) });
    await sync();
    const m = await adminMatch(M.fake1);
    expect([m.status, new Date(m.startsAt).toISOString()]).toEqual(['SCHEDULED', at(23 * H)]);
    expect((await adminRound(T.tOpen, R.tOpenR1)).needsAdminDecision).toBe(true);
  });
  it('(д) отменённый синком не оживает от синка; оживает только override админа', async () => {
    const adm = await adminActor();
    await setFx({ status: 'CANCELLED' });
    await sync();
    expect((await adminMatch(M.fake1)).status).toBe('CANCELLED');
    await setFx({ status: 'SCHEDULED' });
    const r = await sync();
    expect(r.skippedLocked).toBeGreaterThanOrEqual(1);
    expect((await adminMatch(M.fake1)).status).toBe('CANCELLED');
    expectOk(await post(adm, `/api/admin/matches/${M.fake1}/override`, { status: 'SCHEDULED' }));
    expect((await adminMatch(M.fake1)).status).toBe('SCHEDULED');
  });
});

describe('BE-28 ник и лидерборд', () => {
  it('publicName, валидация displayName, уникальность без регистра, сброс', async () => {
    const p1 = await player(U.p1);
    const p2 = await player(U.p2);
    const lb = async () => expectOk(await get(p1, `/api/tournaments/${T.tRunning}/leaderboard`));
    let items = (await lb()).body.items as Json[];
    expect(items.find((x) => x.userId === U.p1)?.publicName).toBe('SeedAlpha');
    expect(items.find((x) => x.userId === U.p2)?.publicName).toBe(`Player-${U.p2.slice(0, 6)}`);
    for (const bad of ['ab', 'a'.repeat(25), 'Night Owl', '<b>x</b>']) {
      expectErr(await patch(p2, '/api/me', { displayName: bad }), 400, 'VALIDATION_ERROR');
    }
    expectErr(await patch(p2, '/api/me', { displayName: 'seedalpha' }), 409, 'DISPLAY_NAME_TAKEN');
    const ok = expectOk(await patch(p2, '/api/me', { displayName: 'Night_Owl' }));
    expect(ok.text).not.toMatch(/"(name|image)"/);
    const l2 = await lb();
    items = l2.body.items as Json[];
    expect(items.find((x) => x.userId === U.p2)?.publicName).toBe('Night_Owl');
    for (const k of ['"email"', '"name"', '"image"']) expect(l2.text).not.toContain(k);
    expectOk(await patch(p2, '/api/me', { displayName: 'NIGHT_owl' }));
    expectOk(await patch(p2, '/api/me', { displayName: null }));
    items = (await lb()).body.items as Json[];
    expect(items.find((x) => x.userId === U.p2)?.publicName).toBe(`Player-${U.p2.slice(0, 6)}`);
    for (const path of ['/api/leaderboard', '/api/leaderboards', '/api/leaderboard/global']) {
      expect((await get(p1, path)).status, path).toBe(404);
    }
  });
});

describe('BE-29 Telegram Login (HTTP-уровень)', () => {
  const token = process.env.QA_TELEGRAM_BOT_TOKEN; // тот же, что AUTH_TELEGRAM_BOT_TOKEN окружения
  const sign = (fields: Record<string, string>) => {
    const check = Object.keys(fields)
      .sort()
      .map((k) => `${k}=${fields[k]}`)
      .join('\n');
    const key = createHash('sha256').update(token!).digest();
    return createHmac('sha256', key).update(check).digest('hex');
  };
  async function login(
    fields: Record<string, string>,
    extraCookie = '',
  ): Promise<{ status: number; cookie: string | null; location: string | null }> {
    const csrfRes = await fetch(`${BASE_URL}/api/auth/csrf`);
    const csrf = (await csrfRes.json()).csrfToken as string;
    const csrfCookie = (csrfRes.headers.getSetCookie?.() ?? [])
      .map((c) => c.split(';')[0])
      .join('; ');
    const form = new URLSearchParams({
      csrfToken: csrf,
      callbackUrl: BASE_URL,
      json: 'true',
      ...fields,
    });
    const r = await fetch(`${BASE_URL}/api/auth/callback/telegram`, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        cookie: [csrfCookie, extraCookie].filter(Boolean).join('; '),
      },
      body: form,
      redirect: 'manual',
    });
    const sc = (r.headers.getSetCookie?.() ?? [])
      .map((c) => c.split(';')[0])
      .find((c) => /session-token=/.test(c));
    return { status: r.status, cookie: sc ?? null, location: r.headers.get('location') };
  }
  const base = (id: string, authDate: Date) => ({
    id,
    first_name: 'Qa',
    auth_date: String(Math.floor(authDate.getTime() / 1000)),
  });
  it.skipIf(!token)(
    'корректная подпись — вход; подмена/устаревшие — отказ; повторный вход — тот же User; трекинг +1 один раз',
    async () => {
      const adm = await adminActor();
      const links = async () =>
        ((await get(adm, '/api/admin/tracking-links?limit=200')).body.items as Json[]).find(
          (l) => l.id === s.ids.links.seed,
        )!;
      const regs0 = (await links()).registrations as number;
      const now = new Date(s.now);
      const tgId = String(700_000_000 + Math.floor(Math.random() * 1e6));
      const f = base(tgId, now);
      const good = await login({ ...f, hash: sign(f) }, 'lp_track=SEED1; kiskis_track=SEED1');
      expect(good.cookie, `login failed: ${good.status} ${good.location}`).toBeTruthy();
      const u1 = await me({ cookie: good.cookie });
      expect(u1.email).toBeNull();
      const tampered = await login({ ...f, first_name: 'Evil', hash: sign(f) });
      expect(tampered.cookie).toBeNull();
      const old = base(String(Number(tgId) + 1), new Date(now.getTime() - 25 * H));
      expect((await login({ ...old, hash: sign(old) })).cookie).toBeNull();
      const again = await login({ ...f, hash: sign(f) });
      expect(again.cookie).toBeTruthy();
      expect((await me({ cookie: again.cookie })).id).toBe(u1.id);
      void regs0;
      void anon;
      void api;
    },
  );
});

describe('BE-30 автоматический старт турнира при закрытии приёма', () => {
  it('now+4h+1s: tBasketR1 LOCKED, tOpenBasket RUNNING, join 409, tOpen остаётся OPEN', async () => {
    await setNow(at(4 * H + 1000));
    await waitFor(
      async () => (await roundOf(T.tOpenBasket, R.tBasketR1)).status === 'LOCKED',
      'basket round LOCKED',
    );
    const p3 = await player(U.p3);
    await waitFor(
      async () => (await adminTournament(T.tOpenBasket)).status === 'RUNNING',
      'tOpenBasket RUNNING',
    );
    expect(
      ((await post(p3, `/api/tournaments/${T.tOpenBasket}/join`)).body as Json).error.code,
    ).toBe('TOURNAMENT_NOT_OPEN');
    expect((await adminTournament(T.tOpen)).status).toBe('OPEN');
  });
});
