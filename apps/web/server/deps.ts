import { Redis } from 'ioredis';
import { createSportsProvider, type SportsProvider } from '@kiskis/engine';
import { getPrisma, type PrismaClient } from '@kiskis/db';
import {
  OffsetClock,
  TICK_JOB,
  TICK_QUEUE,
  createClock,
  loadConfig,
  publishLiveMessage,
  type Clock,
  type LiveUpdateMessage,
} from '@kiskis/shared';
import { getRedisLiveBus, type LiveBus } from './live/bus';

/** Зависимости серверного кода. Тесты подменяют их через `setTestDeps`. */
export interface Deps {
  db: PrismaClient;
  /** Единственный источник времени (AGENTS.md §8 п.2). */
  clock: Clock;
  /** id пользователя из сессии Auth.js (только JWT.sub; role/isBanned читаются из БД отдельно). */
  getSessionUserId(req: Request): Promise<string | null>;
  /** Источник спортивных данных (fake на staging/preview, API-Sports иначе); `null` — не настроен. */
  getProvider(): SportsProvider | null;
  /** Публикация live-сигнала в Redis pub/sub (после коммита). Нет — сигналы не публикуются (тесты без шины). */
  publishLive?(msg: LiveUpdateMessage): Promise<void>;
  /** Шина live-сигналов для потоков SSE (Redis в проде, in-memory в тестах). */
  liveBus?: LiveBus;
  /** Управление временем и воркером для staging-симулятора; только при APP_ENV=staging|preview. */
  simulator?: SimulatorControl;
}

/** Рычаги симулятора (API_CONTRACT §7). В тестах подменяются через `setTestDeps`. */
export interface SimulatorControl {
  /** Поставить `Clock` на точное время. */
  setNow(now: Date): Promise<void>;
  /** Сдвинуть `Clock` на `ms` (может быть отрицательным). */
  shiftBy(ms: number): Promise<void>;
  /** Вернуть реальное время. */
  reset(): Promise<void>;
  /** Поставить в очередь воркера задачу «tick» (отложенные задачи BullMQ живут по реальному времени). */
  enqueueTick(): Promise<void>;
}

let override: Deps | null = null;
let cachedClock: Clock | null = null;
let cachedRedis: Redis | null = null;
let cachedProvider: SportsProvider | null | undefined;
let cachedTickQueue: {
  add: (name: string, data: object, opts: object) => Promise<unknown>;
} | null = null;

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

async function enqueueTick(): Promise<void> {
  if (!cachedTickQueue) {
    const { Queue } = await import('bullmq');
    // BullMQ требует maxRetriesPerRequest = null — отдельное соединение, не общий Redis.
    const connection = new Redis(loadConfig().REDIS_URL, { maxRetriesPerRequest: null });
    cachedTickQueue = new Queue(TICK_QUEUE, { connection });
  }
  await cachedTickQueue.add(TICK_JOB, {}, { removeOnComplete: true, removeOnFail: 100 });
}

function getSimulator(clock: Clock): SimulatorControl | undefined {
  if (!(clock instanceof OffsetClock)) return undefined;
  return {
    setNow: (now) => clock.setOffset(now.getTime() - Date.now()),
    shiftBy: (ms) => clock.advance(ms),
    reset: () => clock.reset(),
    enqueueTick,
  };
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
    simulator: getSimulator(clock),
    publishLive: async (msg) => {
      await publishLiveMessage(getRedis(), msg);
    },
    // Ленивая подписка: Redis-подписчик поднимается только при первом открытии потока SSE.
    get liveBus() {
      return getRedisLiveBus();
    },
    getSessionUserId: async () => {
      const { auth } = await import('./auth/auth');
      const session = await auth();
      return session?.user?.id ?? null;
    },
  };
}
