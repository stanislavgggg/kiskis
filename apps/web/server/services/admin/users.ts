import type { User } from '@kiskis/db';
import { lockTournament } from '@kiskis/engine';
import type { PaginationQuery } from '@kiskis/shared';
import type { ServiceDeps } from '../common';
import { queueLive } from '../../live/collect';
import { notFound, paginate, writeAudit } from './common';

function userDto(u: User, multiAccountFlag: boolean) {
  return {
    id: u.id,
    email: u.email,
    displayName: u.displayName,
    walletAddress: u.walletAddress,
    lastIp: u.lastIp,
    deviceHash: u.deviceHash,
    isBanned: u.isBanned,
    multiAccountFlag,
  };
}

/** Совпадение непустого `lastIp` или `deviceHash` с другим аккаунтом (пустые значения не совпадают). */
async function multiAccountFlags(deps: ServiceDeps, users: User[]): Promise<Set<string>> {
  const ips = [...new Set(users.map((u) => u.lastIp).filter((v): v is string => !!v))];
  const hashes = [...new Set(users.map((u) => u.deviceHash).filter((v): v is string => !!v))];
  const [ipCounts, hashCounts] = await Promise.all([
    ips.length
      ? deps.db.user.groupBy({
          by: ['lastIp'],
          where: { lastIp: { in: ips } },
          _count: { _all: true },
        })
      : [],
    hashes.length
      ? deps.db.user.groupBy({
          by: ['deviceHash'],
          where: { deviceHash: { in: hashes } },
          _count: { _all: true },
        })
      : [],
  ]);
  const dupIps = new Set(ipCounts.filter((r) => r._count._all > 1).map((r) => r.lastIp));
  const dupHashes = new Set(hashCounts.filter((r) => r._count._all > 1).map((r) => r.deviceHash));
  return new Set(
    users
      .filter(
        (u) => (u.lastIp && dupIps.has(u.lastIp)) || (u.deviceHash && dupHashes.has(u.deviceHash)),
      )
      .map((u) => u.id),
  );
}

export async function listUsers(deps: ServiceDeps, q: PaginationQuery) {
  const page = await paginate(q, (args) =>
    deps.db.user.findMany({ ...args, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] }),
  );
  const flagged = await multiAccountFlags(deps, page.items);
  return {
    items: page.items.map((u) => userDto(u, flagged.has(u.id))),
    nextCursor: page.nextCursor,
  };
}

async function oneUserDto(deps: ServiceDeps, u: User) {
  return userDto(u, (await multiAccountFlags(deps, [u])).has(u.id));
}

/**
 * Бан (SPEC §9 п.7): `isBanned`, ALIVE/WINNER-участия → ELIMINATED(BAN), PENDING-выплаты удаляются,
 * PAID не трогаются, приз не перераспределяется, проверку победителя не запускает. Повтор — 200 без записи.
 */
export async function banUser(deps: ServiceDeps, actorId: string, id: string) {
  const user = await deps.db.$transaction(
    async (tx) => {
      const exists = await tx.user.findUnique({ where: { id }, select: { id: true } });
      if (!exists) throw notFound('User');
      // Сериализуем с расчётом/закрытием раундов затронутых турниров (в стабильном порядке — без дедлоков).
      const tournaments = await tx.entry.findMany({
        where: { userId: id },
        select: { tournamentId: true },
        distinct: ['tournamentId'],
        orderBy: { tournamentId: 'asc' },
      });
      for (const t of tournaments) await lockTournament(tx, t.tournamentId);

      const u = await tx.user.findUniqueOrThrow({ where: { id } });
      if (u.isBanned) return { user: u, changed: false };

      const entries = await tx.entry.findMany({
        where: { userId: id, status: { in: ['ALIVE', 'WINNER'] } },
        select: { id: true, tournamentId: true },
        orderBy: { id: 'asc' },
      });
      for (const e of entries) {
        const current = await tx.round.findFirst({
          where: { tournamentId: e.tournamentId, status: { in: ['PENDING', 'LOCKED'] } },
          orderBy: { index: 'asc' },
          select: { index: true },
        });
        await tx.entry.update({
          where: { id: e.id },
          data: {
            status: 'ELIMINATED',
            eliminationReason: 'BAN',
            eliminatedInRound: current?.index ?? null,
          },
        });
      }
      const pending = await tx.payout.findMany({
        where: { userId: id, status: 'PENDING' },
        select: { id: true },
        orderBy: { id: 'asc' },
      });
      if (pending.length)
        await tx.payout.deleteMany({ where: { id: { in: pending.map((p) => p.id) } } });
      const banned = await tx.user.update({ where: { id }, data: { isBanned: true } });
      await writeAudit(tx, deps.clock, {
        actorId,
        action: 'USER_BAN',
        entityType: 'User',
        entityId: id,
        meta: {
          eliminatedEntryIds: entries.map((e) => e.id),
          deletedPayoutIds: pending.map((p) => p.id),
        },
      });
      // Бан меняет статусы и счётчики участий → снимок для каждого затронутого турнира.
      for (const tid of new Set(entries.map((e) => e.tournamentId)))
        queueLive({ tournamentId: tid, kind: 'round' });
      return { user: banned, changed: true };
    },
    { timeout: 30_000 },
  );
  return oneUserDto(deps, user.user);
}

/** Разбан: только флаг, участия не восстанавливаются. Повтор — 200 без записи. */
export async function unbanUser(deps: ServiceDeps, actorId: string, id: string) {
  const u = await deps.db.$transaction(async (tx) => {
    const cur = await tx.user.findUnique({ where: { id } });
    if (!cur) throw notFound('User');
    if (!cur.isBanned) return cur;
    const updated = await tx.user.update({ where: { id }, data: { isBanned: false } });
    await writeAudit(tx, deps.clock, {
      actorId,
      action: 'USER_UNBAN',
      entityType: 'User',
      entityId: id,
    });
    return updated;
  });
  return oneUserDto(deps, u);
}
