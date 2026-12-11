import { beforeEach, describe, expect, it } from 'vitest';
import * as dashboard from './dashboard/route';
import * as tournaments from './tournaments/route';
import * as tournament from './tournaments/[id]/route';
import * as tStatus from './tournaments/[id]/status/route';
import * as tRounds from './tournaments/[id]/rounds/route';
import * as round from './rounds/[roundId]/route';
import * as roundMatches from './rounds/[roundId]/matches/route';
import * as matches from './matches/route';
import * as matchImport from './matches/import/route';
import * as match from './matches/[id]/route';
import * as matchCancel from './matches/[id]/cancel/route';
import * as matchOverride from './matches/[id]/override/route';
import * as logo from './uploads/logo/route';
import * as users from './users/route';
import * as ban from './users/[id]/ban/route';
import * as unban from './users/[id]/unban/route';
import * as payouts from './payouts/route';
import * as markPaid from './payouts/[id]/mark-paid/route';
import * as audit from './audit/route';
import * as links from './tracking-links/route';
import * as link from './tracking-links/[id]/route';
import {
  FakeClock,
  T0,
  auditRows,
  call,
  expectError,
  hasDb,
  mkAdmin,
  mkUser,
  resetDb,
  useTestDeps,
} from '@/server/testing/db';

type H = Parameters<typeof call>[0];
const P = { id: 'x', roundId: 'x' };
// Все админ-эндпоинты контракта §6: [название, handler, метод]
const ENDPOINTS: [string, H, string][] = [
  ['GET dashboard', dashboard.GET, 'GET'],
  ['GET tournaments', tournaments.GET, 'GET'],
  ['POST tournaments', tournaments.POST, 'POST'],
  ['GET tournaments/:id', tournament.GET, 'GET'],
  ['PATCH tournaments/:id', tournament.PATCH, 'PATCH'],
  ['DELETE tournaments/:id', tournament.DELETE, 'DELETE'],
  ['POST tournaments/:id/status', tStatus.POST, 'POST'],
  ['GET tournaments/:id/rounds', tRounds.GET, 'GET'],
  ['POST tournaments/:id/rounds', tRounds.POST, 'POST'],
  ['PATCH rounds/:roundId', round.PATCH, 'PATCH'],
  ['PUT rounds/:roundId/matches', roundMatches.PUT, 'PUT'],
  ['GET matches', matches.GET, 'GET'],
  ['POST matches', matches.POST, 'POST'],
  ['POST matches/import', matchImport.POST, 'POST'],
  ['PATCH matches/:id', match.PATCH, 'PATCH'],
  ['POST matches/:id/cancel', matchCancel.POST, 'POST'],
  ['POST matches/:id/override', matchOverride.POST, 'POST'],
  ['POST uploads/logo', logo.POST, 'POST'],
  ['GET users', users.GET, 'GET'],
  ['POST users/:id/ban', ban.POST, 'POST'],
  ['POST users/:id/unban', unban.POST, 'POST'],
  ['GET payouts', payouts.GET, 'GET'],
  ['POST payouts/:id/mark-paid', markPaid.POST, 'POST'],
  ['GET audit', audit.GET, 'GET'],
  ['GET tracking-links', links.GET, 'GET'],
  ['POST tracking-links', links.POST, 'POST'],
  ['PATCH tracking-links/:id', link.PATCH, 'PATCH'],
  ['DELETE tracking-links/:id', link.DELETE, 'DELETE'],
];

const clock = new FakeClock(T0);

describe.skipIf(!hasDb)('admin API: доступ (401 / 403, роль — по БД)', () => {
  beforeEach(async () => {
    await resetDb();
    useTestDeps(clock);
  });

  it.each(ENDPOINTS)('%s: 401 без сессии', async (_n, handler, method) => {
    await expectError(
      await call(handler, { method, params: P, body: method === 'GET' ? undefined : {} }),
      401,
      'UNAUTHENTICATED',
    );
  });

  it.each(ENDPOINTS)('%s: 403 для игрока, без побочных эффектов', async (_n, handler, method) => {
    const player = await mkUser();
    await expectError(
      await call(handler, {
        method,
        user: player.id,
        params: P,
        body: method === 'GET' ? undefined : {},
      }),
      403,
      'FORBIDDEN',
    );
    expect(await auditRows()).toHaveLength(0);
  });

  it('несуществующий пользователь из сессии → 401', async () => {
    await expectError(await call(dashboard.GET, { user: 'ghost' }), 401, 'UNAUTHENTICATED');
  });

  it('роль берётся из БД на каждом запросе: снятие ADMIN действует сразу', async () => {
    const admin = await mkAdmin();
    expect((await call(dashboard.GET, { user: admin.id })).status).toBe(200);
    const { db } = await import('@/server/testing/db');
    await db.user.update({ where: { id: admin.id }, data: { role: 'PLAYER' } });
    await expectError(await call(dashboard.GET, { user: admin.id }), 403, 'FORBIDDEN');
  });

  it('401/403 раньше валидации тела (не раскрывает схему)', async () => {
    const player = await mkUser();
    await expectError(
      await call(tournaments.POST, { method: 'POST', user: player.id, body: { junk: 1 } }),
      403,
      'FORBIDDEN',
    );
  });

  it('админ проходит; список эндпоинтов покрывает контракт §6 (28 методов)', async () => {
    const admin = await mkAdmin();
    expect((await call(audit.GET, { user: admin.id })).status).toBe(200);
    expect(ENDPOINTS).toHaveLength(28);
  });
});
