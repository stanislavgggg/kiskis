import { beforeEach, describe, expect, it } from 'vitest';
import * as users from './users/route';
import * as ban from './users/[id]/ban/route';
import * as unban from './users/[id]/unban/route';
import * as payouts from './payouts/route';
import * as markPaid from './payouts/[id]/mark-paid/route';
import * as audit from './audit/route';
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
const WALLET = '0x' + 'a'.repeat(40);

const doBan = (id: string) => call(ban.POST, { method: 'POST', user: admin, params: { id } });
const doUnban = (id: string) => call(unban.POST, { method: 'POST', user: admin, params: { id } });
const pay = (id: string) => call(markPaid.POST, { method: 'POST', user: admin, params: { id } });

beforeEach(async () => {
  await resetDb();
  clock.set(T0);
  useTestDeps(clock);
  admin = (await mkAdmin()).id;
});

describe.skipIf(!hasDb)('admin: users', () => {
  it('GET: поля контракта и multiAccountFlag (lastIp / deviceHash; пустые значения не совпадают)', async () => {
    const a = await mkUser({
      lastIp: '1.1.1.1',
      deviceHash: 'd-a',
      displayName: 'Alpha',
      walletAddress: WALLET,
    });
    const b = await mkUser({ lastIp: '1.1.1.1', deviceHash: 'd-b' }); // общий IP с a
    const c = await mkUser({ lastIp: '2.2.2.2', deviceHash: 'd-b' }); // общий deviceHash с b
    const d = await mkUser({ lastIp: '3.3.3.3', deviceHash: 'd-d' }); // уникальный
    const e = await mkUser(); // пустые IP/hash
    const f = await mkUser(); // тоже пустые — не совпадают с e
    const res = await call(users.GET, { user: admin, url: 'http://x/?limit=200' });
    const body = (await res.json()) as { items: Record<string, unknown>[]; nextCursor: null };
    const by = Object.fromEntries(body.items.map((u) => [u.id as string, u]));
    expect(by[a.id]).toEqual({
      id: a.id,
      email: a.email,
      displayName: 'Alpha',
      walletAddress: WALLET,
      lastIp: '1.1.1.1',
      deviceHash: 'd-a',
      isBanned: false,
      multiAccountFlag: true,
    });
    expect(by[b.id]!.multiAccountFlag).toBe(true);
    expect(by[c.id]!.multiAccountFlag).toBe(true);
    expect(by[d.id]!.multiAccountFlag).toBe(false);
    expect(by[e.id]!.multiAccountFlag).toBe(false);
    expect(by[f.id]!.multiAccountFlag).toBe(false);
    expect(by[admin]!.multiAccountFlag).toBe(false);
    expect(await auditRows()).toHaveLength(0);
  });

  it('GET: пагинация; флаг считается по всей базе, а не по странице', async () => {
    const x = await mkUser({ lastIp: '9.9.9.9' });
    for (let i = 0; i < 3; i++) await mkUser();
    await mkUser({ lastIp: '9.9.9.9' });
    const p1 = (await (
      await call(users.GET, { user: admin, url: 'http://x/?limit=2' })
    ).json()) as {
      items: { id: string }[];
      nextCursor: string;
    };
    expect(p1.items).toHaveLength(2);
    const seen = new Set(p1.items.map((u) => u.id));
    let cursor: string | null = p1.nextCursor;
    let flagOfX: boolean | undefined;
    while (cursor) {
      const p = (await (
        await call(users.GET, { user: admin, url: `http://x/?limit=2&cursor=${cursor}` })
      ).json()) as {
        items: { id: string; multiAccountFlag: boolean }[];
        nextCursor: string | null;
      };
      p.items.forEach((u) => {
        seen.add(u.id);
        if (u.id === x.id) flagOfX = u.multiAccountFlag;
      });
      cursor = p.nextCursor;
    }
    expect(seen.size).toBe(6);
    expect(flagOfX).toBe(true);
  });

  describe('ban', () => {
    it('SPEC §9 п.7: isBanned, ALIVE/WINNER → ELIMINATED(BAN) с индексом текущего раунда, PENDING-выплаты удалены, PAID остаются; ровно одна запись USER_BAN', async () => {
      const u = await mkUser({ walletAddress: WALLET });
      const other = await mkUser({ walletAddress: WALLET });
      const t1 = await mkTournament({ status: 'RUNNING' });
      await mkRound(t1.id, { index: 1, status: 'SETTLED' });
      await mkRound(t1.id, { index: 2, status: 'LOCKED' });
      await mkRound(t1.id, { index: 3, status: 'PENDING' });
      const t2 = await mkTournament({ status: 'OPEN' }); // раундов нет → null
      const t3 = await mkTournament({ status: 'FINISHED', prizePerWinner: '50.00' });
      const t4 = await mkTournament({ status: 'FINISHED', prizePerWinner: '50.00' });
      const eAlive = await mkEntry(u.id, t1.id);
      const eOpen = await mkEntry(u.id, t2.id);
      const eWinner = await mkEntry(u.id, t3.id, 'WINNER');
      const eOld = await mkEntry(u.id, t4.id, 'ELIMINATED', {
        eliminatedInRound: 1,
        eliminationReason: 'ROUND',
      });
      const pending = await db.payout.create({
        data: { userId: u.id, tournamentId: t3.id, walletAddress: WALLET, amount: '50.00' },
      });
      const paid = await db.payout.create({
        data: {
          userId: u.id,
          tournamentId: t4.id,
          walletAddress: WALLET,
          amount: '50.00',
          status: 'PAID',
          paidAt: T0,
        },
      });
      const otherPayout = await db.payout.create({
        data: { userId: other.id, tournamentId: t3.id, walletAddress: WALLET, amount: '50.00' },
      });

      const res = await doBan(u.id);
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ id: u.id, isBanned: true });
      expect((await db.user.findUniqueOrThrow({ where: { id: u.id } })).isBanned).toBe(true);
      expect(await db.entry.findUniqueOrThrow({ where: { id: eAlive.id } })).toMatchObject({
        status: 'ELIMINATED',
        eliminationReason: 'BAN',
        eliminatedInRound: 2,
      });
      expect(await db.entry.findUniqueOrThrow({ where: { id: eOpen.id } })).toMatchObject({
        status: 'ELIMINATED',
        eliminationReason: 'BAN',
        eliminatedInRound: null,
      });
      expect(await db.entry.findUniqueOrThrow({ where: { id: eWinner.id } })).toMatchObject({
        status: 'ELIMINATED',
        eliminationReason: 'BAN',
        eliminatedInRound: null,
      });
      expect(await db.entry.findUniqueOrThrow({ where: { id: eOld.id } })).toMatchObject({
        eliminationReason: 'ROUND',
        eliminatedInRound: 1,
      });
      expect(await db.payout.findUnique({ where: { id: pending.id } })).toBeNull();
      expect(await db.payout.findUnique({ where: { id: paid.id } })).not.toBeNull();
      expect(await db.payout.findUnique({ where: { id: otherPayout.id } })).not.toBeNull();
      // prizePerWinner не пересчитывается
      expect(
        (await db.tournament.findUniqueOrThrow({ where: { id: t3.id } })).prizePerWinner?.toFixed(
          2,
        ),
      ).toBe('50.00');

      const rows = await auditRows({ action: 'USER_BAN' });
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ actorId: admin, entityType: 'User', entityId: u.id });
      const meta = rows[0]!.meta as { eliminatedEntryIds: string[]; deletedPayoutIds: string[] };
      expect(meta.eliminatedEntryIds.sort()).toEqual([eAlive.id, eOpen.id, eWinner.id].sort());
      expect(meta.deletedPayoutIds).toEqual([pending.id]);
      expect(JSON.stringify(rows[0]!.meta)).not.toContain(WALLET);
    });

    it('повтор для забаненного — 200 без записи; 404; бан не запускает проверку победителя', async () => {
      const t = await mkTournament({ status: 'RUNNING' });
      await mkRound(t.id, { status: 'LOCKED' });
      const a = await mkUser();
      const b = await mkUser();
      await mkEntry(a.id, t.id);
      const eb = await mkEntry(b.id, t.id);
      expect((await doBan(a.id)).status).toBe(200);
      expect((await doBan(a.id)).status).toBe(200);
      expect(await auditRows({ action: 'USER_BAN' })).toHaveLength(1);
      // остался один ALIVE, но победитель не назначается и турнир не завершается
      expect((await db.entry.findUniqueOrThrow({ where: { id: eb.id } })).status).toBe('ALIVE');
      expect((await db.tournament.findUniqueOrThrow({ where: { id: t.id } })).status).toBe(
        'RUNNING',
      );
      await expectError(await doBan('nope'), 404, 'NOT_FOUND');
    });

    it('параллельные баны одного пользователя → ровно одна запись аудита', async () => {
      const t = await mkTournament({ status: 'OPEN' });
      const u = await mkUser();
      await mkEntry(u.id, t.id);
      const res = await Promise.all([doBan(u.id), doBan(u.id), doBan(u.id)]);
      expect(res.map((r) => r.status)).toEqual([200, 200, 200]);
      expect(await auditRows({ action: 'USER_BAN' })).toHaveLength(1);
    });

    it('забаненный игрок сразу получает 403 USER_BANNED на игровых эндпоинтах (действует мгновенно)', async () => {
      const { POST: join } = await import('@/app/api/tournaments/[id]/join/route');
      const t = await mkTournament({ status: 'OPEN' });
      const u = await mkUser();
      const joinAs = (id: string) => call(join, { method: 'POST', user: id, params: { id: t.id } });
      expect((await joinAs((await mkUser()).id)).status).toBe(200);
      await doBan(u.id);
      await expectError(await joinAs(u.id), 403, 'USER_BANNED');
    });
  });

  it('unban: isBanned=false, участия не восстанавливаются, аудит USER_UNBAN; повтор — без записи; 404', async () => {
    const t = await mkTournament({ status: 'OPEN' });
    const u = await mkUser();
    const e = await mkEntry(u.id, t.id);
    await doBan(u.id);
    const res = await doUnban(u.id);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ isBanned: false });
    expect((await db.entry.findUniqueOrThrow({ where: { id: e.id } })).status).toBe('ELIMINATED');
    expect(await auditRows({ action: 'USER_UNBAN' })).toHaveLength(1);
    await doUnban(u.id);
    expect(await auditRows({ action: 'USER_UNBAN' })).toHaveLength(1);
    const never = await mkUser();
    expect((await doUnban(never.id)).status).toBe(200);
    expect(await auditRows({ action: 'USER_UNBAN' })).toHaveLength(1);
    await expectError(await doUnban('nope'), 404, 'NOT_FOUND');
  });
});

describe.skipIf(!hasDb)('admin: payouts', () => {
  async function mkPayout(over: { banned?: boolean; status?: 'PENDING' | 'PAID' } = {}) {
    const u = await mkUser({
      walletAddress: WALLET,
      displayName: 'Winner1',
      isBanned: over.banned ?? false,
    });
    const t = await mkTournament({ status: 'FINISHED', prizePerWinner: '50.00' });
    const p = await db.payout.create({
      data: {
        userId: u.id,
        tournamentId: t.id,
        walletAddress: WALLET,
        amount: '50.00',
        status: over.status ?? 'PENDING',
        paidAt: over.status === 'PAID' ? T0 : null,
      },
    });
    return { u, t, p };
  }

  it('GET: очередь с email, displayName, wallet, amount + asset, status, paidAt, isBanned; фильтр status', async () => {
    const { u, p } = await mkPayout();
    await mkPayout({ status: 'PAID' });
    const res = await call(payouts.GET, { user: admin });
    const body = (await res.json()) as { items: Record<string, unknown>[] };
    expect(body.items).toHaveLength(2);
    expect(body.items.find((i) => i.id === p.id)).toEqual({
      id: p.id,
      email: u.email,
      displayName: 'Winner1',
      walletAddress: WALLET,
      amount: '50.00',
      asset: 'USDT',
      status: 'PENDING',
      paidAt: null,
      isBanned: false,
    });
    const pending = (await (
      await call(payouts.GET, { user: admin, url: 'http://x/?status=PENDING' })
    ).json()) as { items: unknown[] };
    expect(pending.items).toHaveLength(1);
    await expectError(
      await call(payouts.GET, { user: admin, url: 'http://x/?status=X' }),
      400,
      'VALIDATION_ERROR',
    );
  });

  it('mark-paid: PENDING → PAID, paidAt = Clock.now(), аудит PAYOUT_MARK_PAID; повтор → 409 ALREADY_PAID без записи', async () => {
    const { p } = await mkPayout();
    clock.set(at(3 * H));
    const res = await pay(p.id);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      id: p.id,
      status: 'PAID',
      paidAt: at(3 * H).toISOString(),
      asset: 'USDT',
    });
    expect((await db.payout.findUniqueOrThrow({ where: { id: p.id } })).paidAt).toEqual(at(3 * H));
    const rows = await auditRows({ action: 'PAYOUT_MARK_PAID' });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ actorId: admin, entityType: 'Payout', entityId: p.id });
    expect(rows[0]!.createdAt).toEqual(at(3 * H));
    await expectError(await pay(p.id), 409, 'ALREADY_PAID');
    expect(await auditRows({ action: 'PAYOUT_MARK_PAID' })).toHaveLength(1);
  });

  it('параллельные отметки: одна 200, остальные 409 ALREADY_PAID, одна запись аудита', async () => {
    const { p } = await mkPayout();
    const res = await Promise.all([pay(p.id), pay(p.id), pay(p.id)]);
    expect(res.map((r) => r.status).sort()).toEqual([200, 409, 409]);
    expect(await auditRows({ action: 'PAYOUT_MARK_PAID' })).toHaveLength(1);
  });

  it('mark-paid: бан между проверками и апдейтом (count = 0) → PAYOUT_USER_BANNED, статус PENDING (BE-11)', async () => {
    const { u, p } = await mkPayout();
    const { markPayoutPaid } = await import('@/server/services/admin/payouts');
    // Прокси над db: после первых проверок бан применяется перед условным апдейтом.
    let banned = false;
    const proxied = new Proxy(db, {
      get(target, prop, recv) {
        if (prop !== '$transaction') return Reflect.get(target, prop, recv);
        return (fn: (tx: unknown) => Promise<unknown>) =>
          target.$transaction(async (tx) =>
            fn(
              new Proxy(tx, {
                get(t2, p2, r2) {
                  if (p2 !== 'payout') return Reflect.get(t2, p2, r2);
                  return new Proxy(t2.payout, {
                    get(t3, p3, r3) {
                      if (p3 !== 'updateMany') return Reflect.get(t3, p3, r3);
                      return async (args: never) => {
                        if (!banned) {
                          banned = true;
                          await t2.user.update({ where: { id: u.id }, data: { isBanned: true } });
                        }
                        return t3.updateMany(args);
                      };
                    },
                  });
                },
              }),
            ),
          );
      },
    });
    await expect(
      markPayoutPaid({ db: proxied, clock } as never, admin, p.id),
    ).rejects.toMatchObject({ code: 'PAYOUT_USER_BANNED' });
    expect((await db.payout.findUniqueOrThrow({ where: { id: p.id } })).status).toBe('PENDING');
  });

  it('забаненный пользователь → 409 PAYOUT_USER_BANNED, статус не меняется; PAID у забаненного → ALREADY_PAID', async () => {
    const { p } = await mkPayout({ banned: true });
    await expectError(await pay(p.id), 409, 'PAYOUT_USER_BANNED');
    expect((await db.payout.findUniqueOrThrow({ where: { id: p.id } })).status).toBe('PENDING');
    const { p: paid } = await mkPayout({ banned: true, status: 'PAID' });
    await expectError(await pay(paid.id), 409, 'ALREADY_PAID');
    expect(await auditRows()).toHaveLength(0);
  });

  it('выплата, удалённая баном → 404 NOT_FOUND; несуществующая → 404', async () => {
    const { u, t, p } = await mkPayout();
    await mkEntry(u.id, t.id, 'WINNER');
    await doBan(u.id);
    await expectError(await pay(p.id), 404, 'NOT_FOUND');
    await expectError(await pay('nope'), 404, 'NOT_FOUND');
  });
});

describe.skipIf(!hasDb)('admin: audit log', () => {
  it('GET: новые сверху, actor {id,email}, фильтры entityType/entityId/actorId/action, пагинация; только чтение', async () => {
    const admin2 = await mkAdmin();
    const m = await mkMatch();
    const u = await mkUser();
    clock.set(at(0));
    await doBan(u.id);
    clock.set(at(H));
    await call((await import('./matches/[id]/cancel/route')).POST, {
      method: 'POST',
      user: admin,
      params: { id: m.id },
    });
    clock.set(at(2 * H));
    await call((await import('./users/[id]/unban/route')).POST, {
      method: 'POST',
      user: admin2.id,
      params: { id: u.id },
    });

    const res = await call(audit.GET, { user: admin });
    const body = (await res.json()) as {
      items: {
        action: string;
        actor: { id: string; email: string };
        meta: unknown;
        createdAt: string;
      }[];
      nextCursor: null;
    };
    expect(body.items.map((i) => i.action)).toEqual(['USER_UNBAN', 'MATCH_CANCEL', 'USER_BAN']);
    expect(body.items[0]!.actor).toEqual({ id: admin2.id, email: admin2.email });
    expect(body.items[0]!.createdAt).toBe(at(2 * H).toISOString());
    const q = async (qs: string) =>
      (
        (await (await call(audit.GET, { user: admin, url: `http://x/?${qs}` })).json()) as {
          items: { action: string }[];
        }
      ).items.map((i) => i.action);
    expect(await q('entityType=User')).toEqual(['USER_UNBAN', 'USER_BAN']);
    expect(await q(`entityId=${m.id}`)).toEqual(['MATCH_CANCEL']);
    expect(await q(`actorId=${admin2.id}`)).toEqual(['USER_UNBAN']);
    expect(await q('action=USER_BAN')).toEqual(['USER_BAN']);
    expect(await q(`entityType=User&entityId=${u.id}&actorId=${admin}`)).toEqual(['USER_BAN']);
    const p1 = (await (
      await call(audit.GET, { user: admin, url: 'http://x/?limit=2' })
    ).json()) as { items: unknown[]; nextCursor: string };
    expect(p1.items).toHaveLength(2);
    const p2 = (await (
      await call(audit.GET, { user: admin, url: `http://x/?limit=2&cursor=${p1.nextCursor}` })
    ).json()) as { items: { action: string }[]; nextCursor: null };
    expect(p2.items.map((i) => i.action)).toEqual(['USER_BAN']);
    await expectError(
      await call(audit.GET, { user: admin, url: 'http://x/?action=HACK' }),
      400,
      'VALIDATION_ERROR',
    );
    await expectError(
      await call(audit.GET, { user: admin, url: 'http://x/?entityType=Foo' }),
      400,
      'VALIDATION_ERROR',
    );
    expect(await db.adminAuditLog.count()).toBe(3); // чтение журнал не пишет
    expect(audit).not.toHaveProperty('POST');
    expect(audit).not.toHaveProperty('PATCH');
    expect(audit).not.toHaveProperty('DELETE');
  });

  it('meta без PII: email / walletAddress / lastIp / deviceHash запрещены схемой аудита', async () => {
    const { writeAudit } = await import('@/server/services/admin/common');
    for (const key of ['email', 'walletAddress', 'lastIp', 'deviceHash']) {
      await expect(
        db.$transaction((tx) =>
          writeAudit(tx, clock, {
            actorId: admin,
            action: 'USER_UNBAN',
            entityType: 'User',
            entityId: 'x',
            meta: { nested: { [key]: 'secret' } },
          }),
        ),
      ).rejects.toThrow();
    }
    expect(await db.adminAuditLog.count()).toBe(0);
  });

  it('откат действия откатывает запись аудита и наоборот (одна транзакция)', async () => {
    const { writeAudit } = await import('@/server/services/admin/common');
    const m = await mkMatch();
    await expect(
      db.$transaction(async (tx) => {
        await tx.match.update({ where: { id: m.id }, data: { league: 'Changed' } });
        await writeAudit(tx, clock, {
          actorId: admin,
          action: 'MATCH_UPDATE',
          entityType: 'Match',
          entityId: m.id,
          meta: { changes: {} },
        });
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect((await db.match.findUniqueOrThrow({ where: { id: m.id } })).league).toBe('League');
    expect(await db.adminAuditLog.count()).toBe(0);
  });
});
