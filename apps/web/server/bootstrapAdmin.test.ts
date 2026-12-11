import { beforeEach, describe, expect, it } from 'vitest';
import { bootstrapAdmin } from '@kiskis/db';
import { db, hasDb, mkUser, resetDb } from './testing/db';

describe.skipIf(!hasDb)('bootstrapAdmin', () => {
  beforeEach(resetDb);

  it('без email — пропуск, ничего не создаёт', async () => {
    expect(await bootstrapAdmin(db, undefined)).toEqual({ status: 'skipped' });
    expect(await bootstrapAdmin(db, '  ')).toEqual({ status: 'skipped' });
    expect(await db.user.count()).toBe(0);
  });

  it('создаёт админа (email в нижнем регистре); повтор идемпотентен', async () => {
    const r = await bootstrapAdmin(db, ' Boss@Example.TEST ');
    expect(r).toMatchObject({ status: 'created', email: 'boss@example.test' });
    expect(await bootstrapAdmin(db, 'boss@example.test')).toMatchObject({ status: 'unchanged' });
    const users = await db.user.findMany();
    expect(users).toHaveLength(1);
    expect(users[0]!.role).toBe('ADMIN');
  });

  it('повышает существующего игрока', async () => {
    const u = await mkUser({ email: 'p@example.test' });
    expect(await bootstrapAdmin(db, 'p@example.test')).toMatchObject({
      status: 'promoted',
      userId: u.id,
    });
    expect((await db.user.findUniqueOrThrow({ where: { id: u.id } })).role).toBe('ADMIN');
  });

  it('гонка двух релизов: параллельный вызов не падает, остаётся один админ', async () => {
    const rs = await Promise.all([
      bootstrapAdmin(db, 'race@example.test'),
      bootstrapAdmin(db, 'race@example.test'),
      bootstrapAdmin(db, 'race@example.test'),
    ]);
    expect(rs.some((r) => r.status === 'created')).toBe(true);
    const users = await db.user.findMany({ where: { email: 'race@example.test' } });
    expect(users).toHaveLength(1);
    expect(users[0]!.role).toBe('ADMIN');
  });

  it('P2002 при create (проигранная гонка) → читает победителя, без ошибки', async () => {
    const winner = await mkUser({ email: 'w@example.test', role: 'ADMIN' });
    let first = true;
    const racing = new Proxy(db, {
      get(t, k, r) {
        if (k !== 'user') return Reflect.get(t, k, r);
        return new Proxy(t.user, {
          get(ut, uk, ur) {
            if (uk === 'findUnique' && first) {
              first = false;
              return async () => null; // «ещё нет» — затем create упадёт на P2002
            }
            return Reflect.get(ut, uk, ur);
          },
        });
      },
    });
    expect(await bootstrapAdmin(racing, 'w@example.test')).toMatchObject({
      status: 'unchanged',
      userId: winner.id,
    });
  });

  it('невалидный email — ошибка', async () => {
    await expect(bootstrapAdmin(db, 'not-an-email')).rejects.toThrow(/valid email/);
  });
});
