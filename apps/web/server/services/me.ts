import type { User } from '@kiskis/db';
import {
  ApiError,
  PRIZE_ASSET,
  publicName,
  type MeResponse,
  type PatchMeBody,
} from '@kiskis/shared';
import { isUniqueViolation, iso, money, type ServiceDeps, type Tx } from './common';

export async function getMe(deps: ServiceDeps, userId: string): Promise<MeResponse> {
  const user = await deps.db.user.findUniqueOrThrow({
    where: { id: userId },
    include: {
      trackingLink: { select: { code: true } },
      entries: { orderBy: { createdAt: 'asc' } },
      payouts: { orderBy: { createdAt: 'asc' } },
    },
  });
  return {
    id: user.id,
    email: user.email,
    displayName: user.displayName,
    publicName: publicName(user),
    role: user.role,
    walletAddress: user.walletAddress,
    isBanned: user.isBanned,
    qualifiedAt: user.qualifiedAt ? iso(user.qualifiedAt) : null,
    trackingLink: user.trackingLink ? { code: user.trackingLink.code } : null,
    entries: user.entries.map((e) => ({
      tournamentId: e.tournamentId,
      status: e.status,
      eliminatedInRound: e.eliminatedInRound,
      eliminationReason: e.eliminationReason,
    })),
    payouts: user.payouts.map((p) => ({
      kind: p.kind,
      tournamentId: p.tournamentId,
      seasonId: p.seasonId,
      amount: money(p.amount),
      asset: PRIZE_ASSET,
      status: p.status,
      paidAt: p.paidAt ? iso(p.paidAt) : null,
    })),
  };
}

/**
 * Создаёт отложенные `Payout` для `WINNER`-участий без выплаты (SPEC §2.7): сумма — зафиксированный
 * `Tournament.prizePerWinner`, кошелёк — снимок. Забаненному выплата не создаётся. Идемпотентно.
 */
export async function createDeferredPayouts(
  tx: Tx,
  user: Pick<User, 'id' | 'isBanned'>,
  wallet: string,
): Promise<void> {
  if (user.isBanned) return;
  const winners = await tx.entry.findMany({
    where: { userId: user.id, status: 'WINNER', tournament: { prizePerWinner: { not: null } } },
    include: { tournament: { select: { prizePerWinner: true } } },
  });
  for (const w of winners) {
    const amount = w.tournament.prizePerWinner;
    if (!amount) continue;
    // Уже созданная выплата хранит снимок кошелька и не меняется. Параллельный PATCH мог
    // создать её раньше (P2002) — это не ошибка. SAVEPOINT, чтобы транзакция не сломалась.
    await tx.$executeRaw`SAVEPOINT payout_create`;
    try {
      await tx.payout.create({
        data: { userId: user.id, tournamentId: w.tournamentId, walletAddress: wallet, amount },
      });
      await tx.$executeRaw`RELEASE SAVEPOINT payout_create`;
    } catch (e) {
      if (!isUniqueViolation(e)) throw e;
      await tx.$executeRaw`ROLLBACK TO SAVEPOINT payout_create`;
    }
  }
}

export async function patchMe(
  deps: ServiceDeps,
  userId: string,
  body: PatchMeBody,
): Promise<MeResponse> {
  try {
    await deps.db.$transaction(async (tx) => {
      const user = await tx.user.findUniqueOrThrow({ where: { id: userId } });
      const data: {
        displayName?: string | null;
        displayNameKey?: string | null;
        walletAddress?: string;
      } = {};
      if (body.displayName !== undefined) {
        data.displayName = body.displayName;
        data.displayNameKey = body.displayName === null ? null : body.displayName.toLowerCase();
        if (data.displayNameKey) {
          const taken = await tx.user.findFirst({
            where: { displayNameKey: data.displayNameKey, NOT: { id: userId } },
            select: { id: true },
          });
          if (taken) throw new ApiError('DISPLAY_NAME_TAKEN', 'Display name is already taken');
        }
      }
      if (body.walletAddress !== undefined) data.walletAddress = body.walletAddress;
      await tx.user.update({ where: { id: userId }, data });
      if (body.walletAddress !== undefined)
        await createDeferredPayouts(tx, user, body.walletAddress);
    });
  } catch (e) {
    // Гонка двух PATCH с одним ником: ловим ошибку уникальности, а не 500.
    if (isUniqueViolation(e, 'displayNameKey'))
      throw new ApiError('DISPLAY_NAME_TAKEN', 'Display name is already taken');
    throw e;
  }
  return getMe(deps, userId);
}
