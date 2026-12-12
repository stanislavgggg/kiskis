import {
  LIVE_CHANNEL_ALL,
  liveTournamentChannel,
  liveUpdateMessageSchema,
  type LiveUpdateMessage,
} from './schemas/live';

/** Минимум от клиента Redis для публикации (ioredis совместим). */
export interface LivePublisherClient {
  publish(channel: string, message: string): Promise<unknown>;
}

/** Канал сообщения: `live:all` при `tournamentId = null`, иначе `live:tournament:<id>`. */
export function liveChannelFor(msg: LiveUpdateMessage): string {
  return msg.tournamentId === null ? LIVE_CHANNEL_ALL : liveTournamentChannel(msg.tournamentId);
}

/**
 * Публикует live-сигнал (API_CONTRACT §8 «Live-публикация»). Вызывать **после** коммита транзакции.
 * Ошибка публикации логируется и не пробрасывается — данные не теряются (снимок при переподключении, polling).
 * Возвращает `true`, если сообщение ушло.
 */
export async function publishLiveMessage(
  client: LivePublisherClient,
  msg: LiveUpdateMessage,
  log: (m: string, e?: unknown) => void = (m, e) => console.error(m, e),
): Promise<boolean> {
  try {
    const parsed = liveUpdateMessageSchema.parse(msg);
    await client.publish(liveChannelFor(parsed), JSON.stringify(parsed));
    return true;
  } catch (e) {
    log('[live] publish failed', e);
    return false;
  }
}
