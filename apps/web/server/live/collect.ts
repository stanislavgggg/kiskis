import { AsyncLocalStorage } from 'node:async_hooks';
import type { LiveUpdateMessage } from '@kiskis/shared';
import type { Deps } from '../deps';

/**
 * Сбор live-сигналов на время HTTP-запроса. Сервисы вызывают `queueLive*` в любой момент (в т.ч. внутри
 * транзакции), реальная публикация — `flushLive` из `api()` **после** возврата обработчика, т.е. после коммита
 * (API_CONTRACT §8 «Live-публикация»). Вне контекста запроса вызовы — no-op.
 */
type Item =
  | { type: 'message'; msg: LiveUpdateMessage }
  | { type: 'round'; roundId: string; kind: LiveUpdateMessage['kind'] }
  | { type: 'matches'; matchIds: string[] };

const als = new AsyncLocalStorage<Item[]>();

export async function collectLive<T>(fn: () => Promise<T>): Promise<{ value: T; items: Item[] }> {
  const items: Item[] = [];
  const value = await als.run(items, fn);
  return { value, items };
}

export function queueLive(msg: LiveUpdateMessage): void {
  als.getStore()?.push({ type: 'message', msg });
}
/** Сигнал по раунду: турнир определяется при публикации. */
export function queueLiveRound(roundId: string, kind: LiveUpdateMessage['kind'] = 'round'): void {
  als.getStore()?.push({ type: 'round', roundId, kind });
}
/** Сигнал `kind = "match"` по матчам; матчи без раунда сообщений не порождают. */
export function queueLiveMatches(matchIds: string[]): void {
  if (matchIds.length) als.getStore()?.push({ type: 'matches', matchIds });
}

/** Публикует собранные сигналы. Ошибки логируются, наружу не выходят (не откатывают уже закоммиченное). */
export async function flushLive(deps: Deps, items: Item[]): Promise<void> {
  if (items.length === 0 || !deps.publishLive) return;
  try {
    const out = new Map<string, LiveUpdateMessage>();
    const add = (m: LiveUpdateMessage) => {
      const key = `${m.tournamentId ?? '*'}|${m.kind}`;
      const prev = out.get(key);
      if (!prev)
        out.set(key, { ...m, matchIds: m.matchIds ? [...new Set(m.matchIds)] : undefined });
      else if (m.matchIds) prev.matchIds = [...new Set([...(prev.matchIds ?? []), ...m.matchIds])];
    };
    for (const it of items) {
      if (it.type === 'message') add(it.msg);
      else if (it.type === 'round') {
        const r = await deps.db.round.findUnique({
          where: { id: it.roundId },
          select: { tournamentId: true },
        });
        if (r) add({ tournamentId: r.tournamentId, kind: it.kind });
      } else {
        const rows = await deps.db.match.findMany({
          where: { id: { in: it.matchIds }, roundId: { not: null } },
          select: { id: true, round: { select: { tournamentId: true } } },
        });
        for (const m of rows)
          if (m.round) add({ tournamentId: m.round.tournamentId, kind: 'match', matchIds: [m.id] });
      }
    }
    for (const msg of out.values()) await deps.publishLive(msg);
  } catch (e) {
    console.error('[live] flush failed', e);
  }
}
