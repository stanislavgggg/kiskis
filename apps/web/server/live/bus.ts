import { Redis } from 'ioredis';
import {
  LIVE_CHANNEL_ALL,
  LIVE_CHANNEL_PREFIX,
  liveChannelFor,
  liveUpdateMessageSchema,
  loadConfig,
  type LiveUpdateMessage,
} from '@kiskis/shared';

/** Источник live-сигналов для потоков SSE. Одна подписка на процесс web (API_CONTRACT §2.1 п.6). */
export interface LiveBus {
  /** Подписаться на сигналы турнира (включая широковещательные `live:all`). Возвращает отписку. */
  subscribe(tournamentId: string, handler: (msg: LiveUpdateMessage) => void): () => void;
}

/** Реестр слушателей по турнирам; общий для Redis- и in-memory шины. */
class Registry {
  private byTournament = new Map<string, Set<(m: LiveUpdateMessage) => void>>();

  add(tournamentId: string, h: (m: LiveUpdateMessage) => void): () => void {
    let set = this.byTournament.get(tournamentId);
    if (!set) this.byTournament.set(tournamentId, (set = new Set()));
    set.add(h);
    return () => {
      set!.delete(h);
      if (set!.size === 0) this.byTournament.delete(tournamentId);
    };
  }

  dispatch(msg: LiveUpdateMessage): void {
    if (msg.tournamentId === null) {
      for (const set of this.byTournament.values()) for (const h of [...set]) safe(h, msg);
      return;
    }
    const set = this.byTournament.get(msg.tournamentId);
    if (set) for (const h of [...set]) safe(h, msg);
  }
}

function safe(h: (m: LiveUpdateMessage) => void, m: LiveUpdateMessage): void {
  try {
    h(m);
  } catch (e) {
    console.error('[live] handler failed', e);
  }
}

/** Шина в памяти процесса: для тестов и локальной разработки без Redis. `publish` доставляет синхронно. */
export function createInMemoryLiveBus(): LiveBus & {
  publish(msg: LiveUpdateMessage): Promise<void>;
  published: LiveUpdateMessage[];
} {
  const reg = new Registry();
  const published: LiveUpdateMessage[] = [];
  return {
    published,
    subscribe: (id, h) => reg.add(id, h),
    async publish(msg) {
      published.push(msg);
      reg.dispatch(msg);
    },
  };
}

/** Разбор сообщения из Redis; мусор игнорируется. */
export function parseLiveMessage(raw: string): LiveUpdateMessage | null {
  try {
    const r = liveUpdateMessageSchema.safeParse(JSON.parse(raw));
    return r.success ? r.data : null;
  } catch {
    return null;
  }
}

let redisBus: LiveBus | null = null;

/** Redis pub/sub шина процесса: одна подписка на `live:tournament:*` и `live:all`, дальше — раздача в памяти. */
export function getRedisLiveBus(): LiveBus {
  if (redisBus) return redisBus;
  const reg = new Registry();
  const sub = new Redis(loadConfig().REDIS_URL, { maxRetriesPerRequest: null });
  sub.on('error', (e) => console.error('[live] redis subscriber error', e));
  void sub.psubscribe(`${LIVE_CHANNEL_PREFIX}*`, LIVE_CHANNEL_ALL).catch((e) => {
    console.error('[live] subscribe failed', e);
  });
  sub.on('pmessage', (_pattern, channel, raw) => {
    const msg = parseLiveMessage(raw);
    // Канал и тело должны совпадать: чужой/испорченный сигнал не раздаём.
    if (msg && liveChannelFor(msg) === channel) reg.dispatch(msg);
  });
  redisBus = { subscribe: (id, h) => reg.add(id, h) };
  return redisBus;
}
