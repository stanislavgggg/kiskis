import { getPrisma } from './index';
import { bootstrapAdmin } from './bootstrapAdmin';

// Запуск: `pnpm bootstrap:admin` (на релизе, после `prisma migrate deploy`). Секретов не использует.
const db = getPrisma();
try {
  const r = await bootstrapAdmin(db, process.env.BOOTSTRAP_ADMIN_EMAIL);
  if (r.status === 'skipped')
    console.log('[bootstrap-admin] BOOTSTRAP_ADMIN_EMAIL is not set — skipped');
  else console.log(`[bootstrap-admin] ${r.status}: ${r.email}`);
} catch (e) {
  console.error('[bootstrap-admin] failed', e);
  process.exitCode = 1;
} finally {
  await db.$disconnect();
}
