import { Redis } from 'ioredis';
import { getPrisma, type PrismaClient } from '@kiskis/db';
import { OffsetClock, createClock, loadConfig, type Clock } from '@kiskis/shared';

/** Зависимости серверного кода. Тесты подменяют их через `setTestDeps`. */
export interface Deps {
  db: PrismaClient;
  /** Единственный источник времени (AGENTS.md §8 п.2). */
  clock: Clock;
  /** id пользователя из сессии Auth.js (только JWT.sub; role/isBanned читаются из БД отдельно). */
  getSessionUserId(req: Request): Promise<string | null>;
}

let override: Deps | null = null;
let cachedClock: Clock | null = null;

export function setTestDeps(deps: Deps | null): void {
  override = deps;
}

function getClock(): Clock {
  if (!cachedClock) {
    const config = loadConfig();
    const redis = ['staging', 'preview'].includes(config.APP_ENV)
      ? new Redis(config.REDIS_URL, { maxRetriesPerRequest: 2, lazyConnect: false })
      : null;
    cachedClock = createClock(
      config.APP_ENV,
      redis ?? { get: async () => null, set: async () => null, del: async () => null },
    );
  }
  return cachedClock;
}

export async function getDeps(): Promise<Deps> {
  if (override) return override;
  const clock = getClock();
  // OffsetClock хранит смещение в Redis — подтягиваем на каждый запрос.
  if (clock instanceof OffsetClock) await clock.refresh();
  return {
    db: getPrisma(),
    clock,
    getSessionUserId: async () => {
      const { auth } = await import('./auth/auth');
      const session = await auth();
      return session?.user?.id ?? null;
    },
  };
}
