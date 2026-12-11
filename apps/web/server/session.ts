import { createHash } from 'node:crypto';
import type { User } from '@kiskis/db';
import { ApiError } from '@kiskis/shared';
import type { ApiContext } from './http';

export function clientIp(req: Request): string | null {
  const fwd = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  return fwd || req.headers.get('x-real-ip')?.trim() || null;
}

/** Минимальный анти-мультиакк: клиентский `x-device-id`, иначе хеш UA + языка. Без персональных данных. */
export function deviceHash(req: Request): string | null {
  const id = req.headers.get('x-device-id')?.trim().slice(0, 128);
  const ua = req.headers.get('user-agent') ?? '';
  const lang = req.headers.get('accept-language') ?? '';
  const src = id ? `id:${id}` : ua || lang ? `ua:${ua}|${lang}` : null;
  return src ? createHash('sha256').update(src).digest('hex').slice(0, 32) : null;
}

/**
 * Аутентифицированный пользователь. 401 без сессии; `role`/`isBanned` — свежая запись из БД на каждом запросе
 * (не из JWT). Обновляет `lastIp` / `deviceHash`.
 */
export async function requireUser({ req, deps }: ApiContext): Promise<User> {
  const userId = await deps.getSessionUserId(req);
  if (!userId) throw new ApiError('UNAUTHENTICATED', 'Authentication required');
  const user = await deps.db.user.findUnique({ where: { id: userId } });
  if (!user) throw new ApiError('UNAUTHENTICATED', 'Authentication required');

  const lastIp = clientIp(req);
  const dh = deviceHash(req);
  const data: { lastIp?: string; deviceHash?: string } = {};
  if (lastIp && lastIp !== user.lastIp) data.lastIp = lastIp;
  if (dh && dh !== user.deviceHash) data.deviceHash = dh;
  if (Object.keys(data).length > 0) return deps.db.user.update({ where: { id: user.id }, data });
  return user;
}

/** Игровое действие: забаненному — 403 `USER_BANNED`. */
export async function requireActivePlayer(ctx: ApiContext): Promise<User> {
  const user = await requireUser(ctx);
  if (user.isBanned) throw new ApiError('USER_BANNED', 'Account is banned');
  return user;
}

export async function requireAdmin(ctx: ApiContext): Promise<User> {
  const user = await requireUser(ctx);
  if (user.role !== 'ADMIN') throw new ApiError('FORBIDDEN', 'Admin only');
  return user;
}
