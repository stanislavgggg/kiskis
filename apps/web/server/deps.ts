import { Redis } from 'ioredis';
import { createSportsProvider, type SportsProvider } from '@kiskis/engine';
import { getPrisma, type PrismaClient } from '@kiskis/db';
import { OffsetClock, createClock, loadConfig, type Clock } from '@kiskis/shared';

/** Зависимости серверного кода. Тесты подменяют их через `setTestDeps`. */
export interface Deps {
  db: PrismaClient;
  /** Единственный источник времени (AGENTS.md §8 п.2). */
  clock: Clock;
  /** id пользователя из сессии Auth.js (только JWT.sub; role/isBanned читаются из БД отдельно). */
  getSessionUserId(req: Request): Promise<string | null>;
  /** Источник спортивных данных (fake на staging/preview, API-Sports иначе); `null` — не настроен. */
  getProvider(): SportsProvider | null;
}

let override: Deps | null = null;
let cachedClock: Clock | null = null;
let cachedRedis: Redis | null = null;
let cachedProvider: SportsProvider | null | undefined;

export function setTestDeps(deps: Deps | null): void {
  override = deps;
}

function getRedis(): Redis {
  if (!cachedRedis) {
    cachedRedis = new Redis(loadConfig().REDIS_URL, {
      maxRetriesPerRequest: 2,
      lazyConnect: false,
    });
  }
  return cachedRedis;
}

function getProvider(): SportsProvider | null {
  if (cachedProvider === undefined) {
    const config = loadConfig();
    cachedProvider = createSportsProvider({
      appEnv: config.APP_ENV,
      apiKey: config.API_SPORTS_KEY,
      // Redis нужен только fake-провайдеру (staging|preview).
      store: ['staging', 'preview'].includes(config.APP_ENV) ? getRedis() : (null as never),
    });
  }
  return cachedProvider;
}

function getClock(): Clock {
  if (!cachedClock) {
    const config = loadConfig();
    const redis = ['staging', 'preview'].includes(config.APP_ENV) ? getRedis() : null;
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
    getProvider,
    getSessionUserId: async () => {
      const { auth } = await import('./auth/auth');
      const session = await auth();
      return session?.user?.id ?? null;
    },
  };
}
