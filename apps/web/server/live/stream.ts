import {
  ApiError,
  LIVE_EVENT_DATA_SCHEMAS,
  LIVE_LIMITS,
  LIVE_TIMING,
  OffsetClock,
  type Clock,
  type LiveEventType,
  type LiveUpdateMessage,
  type TournamentGridResponse,
} from '@kiskis/shared';
import type { LiveBus } from './bus';
import { matchEventFromGrid } from './grid';

// Поток SSE `GET /api/tournaments/:id/live` (API_CONTRACT §2.1 «Поток», SPEC §11.1).

// ---------- Лимиты потоков (в памяти процесса, п.7) ----------
const perIp = new Map<string, number>();
let perProcess = 0;

/** Занять слот потока; сверх лимита — 429 `TOO_MANY_STREAMS`. Возвращает освобождение (идемпотентное). */
export function acquireStreamSlot(ip: string | null): () => void {
  const key = ip ?? 'unknown';
  if (
    (perIp.get(key) ?? 0) >= LIVE_LIMITS.maxStreamsPerIp ||
    perProcess >= LIVE_LIMITS.maxStreamsPerProcess
  )
    throw new ApiError('TOO_MANY_STREAMS', 'Too many open live streams');
  perIp.set(key, (perIp.get(key) ?? 0) + 1);
  perProcess++;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    perProcess--;
    const left = (perIp.get(key) ?? 1) - 1;
    if (left <= 0) perIp.delete(key);
    else perIp.set(key, left);
  };
}

/** Для тестов. */
export function resetStreamLimits(): void {
  perIp.clear();
  perProcess = 0;
}
export const streamStats = () => ({ perProcess, ips: perIp.size });

// ---------- Сборка потока ----------
export interface StreamEnv {
  clock: Clock;
  bus: LiveBus;
  tournamentId: string;
  /** Полный снимок для этого пользователя (тот же, что `GET .../grid`). 404 → поток закрывается. */
  loadGrid(): Promise<TournamentGridResponse>;
  /** Освободить слот при закрытии. */
  release?: () => void;
  /** Закрытие по сигналу клиента. */
  signal?: AbortSignal;
}

const enc = new TextEncoder();
export const sseFrame = (event: LiveEventType, data: unknown) =>
  `event: ${event}\ndata: ${JSON.stringify(LIVE_EVENT_DATA_SCHEMAS[event].parse(data))}\n\n`;

interface Pending {
  snapshot: boolean;
  entries: boolean;
  matchIds: Set<string>;
}

/** Тело потока: `retry`, `snapshot`, изменения (с окном объединения), `ping`, закрытие через `streamMaxSeconds`. */
export function createLiveStream(env: StreamEnv): ReadableStream<Uint8Array> {
  let cleanup: () => void = () => {};
  return new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false;
      let unsubscribe: (() => void) | null = null;
      let debounce: ReturnType<typeof setTimeout> | null = null;
      let pingTimer: ReturnType<typeof setInterval> | null = null;
      let maxTimer: ReturnType<typeof setTimeout> | null = null;
      let pending: Pending = { snapshot: false, entries: false, matchIds: new Set() };
      let chain: Promise<void> = Promise.resolve();
      let ready = false;

      const close = () => {
        if (closed) return;
        closed = true;
        if (debounce) clearTimeout(debounce);
        if (pingTimer) clearInterval(pingTimer);
        if (maxTimer) clearTimeout(maxTimer);
        unsubscribe?.();
        env.release?.();
        try {
          controller.close();
        } catch {
          /* уже закрыт клиентом */
        }
      };
      cleanup = close;
      const write = (s: string) => {
        if (closed) return;
        try {
          controller.enqueue(enc.encode(s));
        } catch {
          close();
        }
      };
      const refreshClock = async () => {
        if (env.clock instanceof OffsetClock) await env.clock.refresh();
      };
      const now = () => env.clock.now().toISOString();

      const flush = async () => {
        const p = pending;
        pending = { snapshot: false, entries: false, matchIds: new Set() };
        if (closed || (!p.snapshot && !p.entries && p.matchIds.size === 0)) return;
        try {
          await refreshClock();
          const grid = await env.loadGrid();
          if (p.snapshot) {
            write(sseFrame('snapshot', grid));
            return;
          }
          for (const id of p.matchIds) {
            const ev = matchEventFromGrid(grid, id);
            if (!ev) {
              // Матч убран из раунда/неизвестен: не гадаем — снимок.
              write(sseFrame('snapshot', grid));
              return;
            }
            write(sseFrame('match', ev));
          }
          if (p.entries)
            write(
              sseFrame('tournament', {
                serverNow: grid.serverNow,
                aliveCount: grid.tournament.aliveCount,
                totalCount: grid.tournament.totalCount,
              }),
            );
        } catch (e) {
          if (e instanceof ApiError && e.code === 'NOT_FOUND') return close(); // турнир ушёл из публичных
          console.error('[live] stream flush failed', e);
        }
      };
      const schedule = () => {
        if (debounce || !ready) return;
        debounce = setTimeout(() => {
          debounce = null;
          chain = chain.then(flush);
        }, LIVE_TIMING.debounceMs);
      };
      const onMessage = (m: LiveUpdateMessage) => {
        if (closed) return;
        if (m.kind === 'match' && m.matchIds && m.matchIds.length > 0)
          for (const id of m.matchIds) pending.matchIds.add(id);
        else if (m.kind === 'entries') pending.entries = true;
        else pending.snapshot = true; // round | tournament | clock | match без id — «если сомнение, снимок»
        schedule();
      };

      env.signal?.addEventListener('abort', close, { once: true });
      if (env.signal?.aborted) return close();
      write(`retry: ${LIVE_TIMING.retryMs}\n\n`);
      // Сначала подписка, потом снимок — изменение между ними не теряется (придёт следующим событием).
      unsubscribe = env.bus.subscribe(env.tournamentId, onMessage);
      try {
        await refreshClock();
        write(sseFrame('snapshot', await env.loadGrid()));
      } catch (e) {
        if (!(e instanceof ApiError)) console.error('[live] first snapshot failed', e);
        return close();
      }
      ready = true;
      if (pending.snapshot || pending.entries || pending.matchIds.size) schedule();
      pingTimer = setInterval(async () => {
        try {
          await refreshClock();
        } catch {
          /* часы остаются прежними */
        }
        write(sseFrame('ping', { serverNow: now() }));
      }, LIVE_TIMING.pingSeconds * 1000);
      maxTimer = setTimeout(close, LIVE_TIMING.streamMaxSeconds * 1000);
    },
    cancel() {
      cleanup();
    },
  });
}

export function sseResponse(stream: ReadableStream<Uint8Array>): Response {
  return new Response(stream, {
    status: 200,
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Accel-Buffering': 'no',
    },
  });
}
