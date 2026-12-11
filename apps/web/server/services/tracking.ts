import { createHash, randomUUID } from 'node:crypto';
import { TRACKING_CODE_REGEX } from '@kiskis/shared';
import { isUniqueViolation, type ServiceDeps } from './common';

export const TRACKING_COOKIE_VISITOR = 'lp_vid';
export const TRACKING_COOKIE_CODE = 'lp_ref';
export const TRACKING_CODE_MAX_AGE = 60 * 60 * 24 * 30;
export const VISITOR_MAX_AGE = 60 * 60 * 24 * 365;

export const hashVisitor = (visitorId: string): string =>
  createHash('sha256').update(visitorId).digest('hex');
export const newVisitorId = (): string => randomUUID();

/**
 * Уникальный клик (SPEC §2.8): `clicks + 1` только для нового посетителя ссылки (`TrackingClick`).
 * Возвращает false, если код неизвестен.
 */
export async function recordClick(
  deps: ServiceDeps,
  code: string,
  visitorId: string,
): Promise<boolean> {
  if (!TRACKING_CODE_REGEX.test(code)) return false;
  const link = await deps.db.trackingLink.findUnique({ where: { code }, select: { id: true } });
  if (!link) return false;
  try {
    await deps.db.$transaction([
      deps.db.trackingClick.create({
        data: { trackingLinkId: link.id, visitorHash: hashVisitor(visitorId) },
      }),
      deps.db.trackingLink.update({ where: { id: link.id }, data: { clicks: { increment: 1 } } }),
    ]);
  } catch (e) {
    if (!isUniqueViolation(e)) throw e; // повторный клик того же посетителя — не считаем
  }
  return true;
}

/**
 * Привязка трекинг-кода при регистрации: `trackingLinkId` + `registrations + 1` ровно один раз на пользователя.
 * Неизвестный код игнорируется.
 */
export async function attachRegistration(
  deps: ServiceDeps,
  userId: string,
  code: string | null | undefined,
): Promise<boolean> {
  if (!code || !TRACKING_CODE_REGEX.test(code)) return false;
  return deps.db.$transaction(async (tx) => {
    const link = await tx.trackingLink.findUnique({ where: { code }, select: { id: true } });
    if (!link) return false;
    const r = await tx.user.updateMany({
      where: { id: userId, trackingLinkId: null },
      data: { trackingLinkId: link.id },
    });
    if (r.count !== 1) return false;
    await tx.trackingLink.update({
      where: { id: link.id },
      data: { registrations: { increment: 1 } },
    });
    return true;
  });
}
