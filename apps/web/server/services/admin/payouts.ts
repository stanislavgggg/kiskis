import type { Payout, User } from '@kiskis/db';
import { PRIZE_ASSET, type PaginationQuery } from '@kiskis/shared';
import { ApiError } from '@kiskis/shared';
import { iso, money, type ServiceDeps } from '../common';
import { notFound, paginate, writeAudit } from './common';

type PayoutRow = Payout & { user: Pick<User, 'email' | 'displayName' | 'isBanned'> };
const userSelect = { email: true, displayName: true, isBanned: true } as const;

function payoutDto(p: PayoutRow) {
  return {
    id: p.id,
    email: p.user.email,
    displayName: p.user.displayName,
    walletAddress: p.walletAddress,
    amount: money(p.amount),
    asset: PRIZE_ASSET,
    status: p.status,
    paidAt: p.paidAt ? iso(p.paidAt) : null,
    isBanned: p.user.isBanned,
  };
}

export async function listPayouts(
  deps: ServiceDeps,
  q: PaginationQuery & { status?: 'PENDING' | 'PAID' },
) {
  const page = await paginate(q, (args) =>
    deps.db.payout.findMany({
      ...args,
      where: q.status ? { status: q.status } : {},
      include: { user: { select: userSelect } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    }),
  );
  return { items: page.items.map(payoutDto), nextCursor: page.nextCursor };
}

/** PENDING → PAID (ручная выплата вне системы). Повтор — 409 `ALREADY_PAID`; забаненному — 409 `PAYOUT_USER_BANNED`. */
export async function markPayoutPaid(deps: ServiceDeps, actorId: string, id: string) {
  return deps.db.$transaction(async (tx) => {
    const p = await tx.payout.findUnique({
      where: { id },
      include: { user: { select: userSelect } },
    });
    if (!p) throw notFound('Payout');
    if (p.status === 'PAID') throw new ApiError('ALREADY_PAID', 'Payout is already paid');
    if (p.user.isBanned) throw new ApiError('PAYOUT_USER_BANNED', 'Payout user is banned');
    const paidAt = deps.clock.now();
    // Условный апдейт защищает от гонки двух отметок: проигравшая получает ALREADY_PAID.
    const res = await tx.payout.updateMany({
      where: { id, status: 'PENDING', user: { isBanned: false } },
      data: { status: 'PAID', paidAt },
    });
    if (res.count === 0) {
      // Гонка: между проверками и апдейтом выплату могли оплатить, удалить или забанить пользователя — перечитываем.
      const again = await tx.payout.findUnique({
        where: { id },
        include: { user: { select: userSelect } },
      });
      if (!again) throw notFound('Payout');
      if (again.status === 'PENDING' && again.user.isBanned)
        throw new ApiError('PAYOUT_USER_BANNED', 'Payout user is banned');
      throw new ApiError('ALREADY_PAID', 'Payout is already paid');
    }
    await writeAudit(tx, deps.clock, {
      actorId,
      action: 'PAYOUT_MARK_PAID',
      entityType: 'Payout',
      entityId: id,
    });
    return payoutDto({ ...p, status: 'PAID', paidAt });
  });
}
