import type { PrismaClient } from '@prisma/client';

export type BootstrapAdminResult =
  | { status: 'skipped' }
  | { status: 'created' | 'promoted' | 'unchanged'; userId: string; email: string };

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Назначает первого админа по email (`BOOTSTRAP_ADMIN_EMAIL`). Идемпотентно: повтор ничего не меняет.
 * Пустое значение — пропуск (скрипт безопасно запускать на каждом релизе). Email приводится к нижнему регистру,
 * как это делает Auth.js при magic link, поэтому вход по ссылке попадёт в этого же пользователя.
 */
export async function bootstrapAdmin(
  db: PrismaClient,
  rawEmail: string | undefined,
): Promise<BootstrapAdminResult> {
  const email = rawEmail?.trim().toLowerCase();
  if (!email) return { status: 'skipped' };
  if (!EMAIL_RE.test(email)) throw new Error('BOOTSTRAP_ADMIN_EMAIL is not a valid email');

  let existing = await db.user.findUnique({ where: { email } });
  if (!existing) {
    try {
      const u = await db.user.create({ data: { email, role: 'ADMIN' } });
      return { status: 'created', userId: u.id, email };
    } catch (e) {
      // Гонка двух релизов: пользователя создал параллельный процесс (уникальный email) — читаем его.
      if ((e as { code?: string }).code !== 'P2002') throw e;
      existing = await db.user.findUniqueOrThrow({ where: { email } });
    }
  }
  if (existing.role === 'ADMIN') return { status: 'unchanged', userId: existing.id, email };
  await db.user.update({ where: { id: existing.id }, data: { role: 'ADMIN' } });
  return { status: 'promoted', userId: existing.id, email };
}
