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

  it('невалидный email — ошибка', async () => {
    await expect(bootstrapAdmin(db, 'not-an-email')).rejects.toThrow(/valid email/);
  });
});
