import { beforeEach, describe, expect, it } from 'vitest';
import { GET as clickGET } from '@/app/r/[code]/route';
import {
  FakeClock,
  T0,
  call,
  db,
  hasDb,
  mkTrackingLink,
  mkUser,
  resetDb,
  useTestDeps,
} from '@/server/testing/db';
import { attachRegistration, hashVisitor } from '@/server/services/tracking';
import { findOrCreateTelegramUser } from '@/server/auth/telegram-user';

const clock = new FakeClock(T0);
const click = (code: string, cookie?: string) =>
  clickGET(new Request(`http://x/r/${code}`, { headers: cookie ? { cookie } : {} }), {
    params: Promise.resolve({ code }),
  });
const cookiesOf = (res: Response) => res.headers.getSetCookie();
const vid = (res: Response) => /lp_vid=([^;]+)/.exec(cookiesOf(res).join('\n'))![1]!;

describe.skipIf(!hasDb)('tracking links', () => {
  beforeEach(async () => {
    await resetDb();
    useTestDeps(clock);
  });

  describe('GET /r/:code', () => {
    it('first click: clicks+1, cookies set (visitor + code), redirect', async () => {
      const link = await mkTrackingLink({ code: 'SEED1' });
      const res = await click('SEED1');
      expect(res.status).toBe(302);
      expect(res.headers.get('location')).toBe('/');
      const sc = cookiesOf(res).join('\n');
      expect(sc).toContain('lp_ref=SEED1');
      expect(sc).toMatch(/lp_vid=[^;]+; Path=\/; Max-Age=\d+; HttpOnly/);
      expect((await db.trackingLink.findUniqueOrThrow({ where: { id: link.id } })).clicks).toBe(1);
      expect(await db.trackingClick.count()).toBe(1);
    });

    it('repeat click from the same visitor (cookie) does not increase clicks; new visitor does', async () => {
      const link = await mkTrackingLink({ code: 'SEED1' });
      const first = await click('SEED1');
      const id = vid(first);
      await click('SEED1', `lp_vid=${id}`);
      await click('SEED1', `lp_vid=${id}; lp_ref=SEED1`);
      expect((await db.trackingLink.findUniqueOrThrow({ where: { id: link.id } })).clicks).toBe(1);
      await click('SEED1');
      expect((await db.trackingLink.findUniqueOrThrow({ where: { id: link.id } })).clicks).toBe(2);
      expect(await db.trackingClick.count({ where: { visitorHash: hashVisitor(id) } })).toBe(1);
    });

    it('parallel clicks from one visitor count once', async () => {
      const link = await mkTrackingLink({ code: 'SEED1' });
      await Promise.all(Array.from({ length: 6 }, () => click('SEED1', 'lp_vid=same-visitor')));
      expect((await db.trackingLink.findUniqueOrThrow({ where: { id: link.id } })).clicks).toBe(1);
    });

    it('unknown / malformed code: redirect without counting and without cookies', async () => {
      await mkTrackingLink({ code: 'SEED1' });
      for (const c of ['NOPE', 'bad code!', 'x']) {
        const res = await click(c);
        expect(res.status).toBe(302);
        expect(cookiesOf(res)).toHaveLength(0);
      }
      expect(await db.trackingClick.count()).toBe(0);
    });
  });

  describe('registration attribution', () => {
    it('binds trackingLinkId and registrations+1 exactly once per user', async () => {
      const link = await mkTrackingLink({ code: 'SEED1' });
      const u = await mkUser();
      expect(await attachRegistration({ db, clock }, u.id, 'SEED1')).toBe(true);
      expect(await attachRegistration({ db, clock }, u.id, 'SEED1')).toBe(false);
      expect(
        await Promise.all(
          Array.from({ length: 4 }, () => attachRegistration({ db, clock }, u.id, 'SEED1')),
        ),
      ).toEqual([false, false, false, false]);
      const l = await db.trackingLink.findUniqueOrThrow({ where: { id: link.id } });
      expect(l.registrations).toBe(1);
      expect((await db.user.findUniqueOrThrow({ where: { id: u.id } })).trackingLinkId).toBe(
        link.id,
      );
    });

    it('does not rebind an already attributed user; ignores unknown/empty code', async () => {
      const a = await mkTrackingLink({ code: 'AAA' });
      const b = await mkTrackingLink({ code: 'BBB' });
      const u = await mkUser();
      await attachRegistration({ db, clock }, u.id, 'AAA');
      expect(await attachRegistration({ db, clock }, u.id, 'BBB')).toBe(false);
      expect(await attachRegistration({ db, clock }, u.id, 'ZZZ')).toBe(false);
      expect(await attachRegistration({ db, clock }, u.id, null)).toBe(false);
      expect((await db.trackingLink.findUniqueOrThrow({ where: { id: a.id } })).registrations).toBe(
        1,
      );
      expect((await db.trackingLink.findUniqueOrThrow({ where: { id: b.id } })).registrations).toBe(
        0,
      );
    });
  });

  describe('Telegram user (Account credentials/telegram)', () => {
    it('creates user without email, attributes to link, idempotent for same telegram id', async () => {
      const link = await mkTrackingLink({ code: 'TG1' });
      const first = await findOrCreateTelegramUser({ db, clock }, '900000008', 'TG1');
      expect(first.created).toBe(true);
      const u = await db.user.findUniqueOrThrow({
        where: { id: first.id },
        include: { accounts: true },
      });
      expect(u.email).toBeNull();
      expect(u.name).toBeNull();
      expect(u.trackingLinkId).toBe(link.id);
      expect(u.accounts[0]).toMatchObject({
        type: 'credentials',
        provider: 'telegram',
        providerAccountId: '900000008',
      });
      const second = await findOrCreateTelegramUser({ db, clock }, '900000008', 'TG1');
      expect(second).toEqual({ id: first.id, created: false });
      expect(
        (await db.trackingLink.findUniqueOrThrow({ where: { id: link.id } })).registrations,
      ).toBe(1);
    });

    it('parallel first logins create a single user', async () => {
      const res = await Promise.all(
        Array.from({ length: 5 }, () => findOrCreateTelegramUser({ db, clock }, '777', null)),
      );
      expect(new Set(res.map((r) => r.id)).size).toBe(1);
      expect(await db.user.count()).toBe(1);
    });
  });
});

void call;
