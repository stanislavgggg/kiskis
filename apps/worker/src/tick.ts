import type { Job } from 'bullmq';
import {
  lockDueRounds,
  runSyncIteration,
  settleReadyRounds,
  type Db,
  type LockResult,
  type SettleResult,
  type SportsProvider,
  type SyncResult,
} from '@kiskis/engine';
import {
  SYNC_JOB,
  TICK_JOB,
  TICK_QUEUE,
  isSimulatorEnabled,
  type AppEnv,
  type Clock,
  type LiveUpdateMessage,
} from '@kiskis/shared';

export { SYNC_JOB, TICK_JOB, TICK_QUEUE };

export interface WorkerDeps {
  db: Db;
  /** Единственный источник времени. Перед тиком вызывается `refreshClock` (OffsetClock читает Redis). */
  clock: Clock;
  refreshClock?: () => Promise<unknown>;
  appEnv: AppEnv;
  /** `null` — провайдер не настроен (нет API_SPORTS_KEY вне staging/preview): синк отключён. */
  provider: SportsProvider | null;
  log?: (msg: string, extra?: unknown) => void;
  /**
   * Публикация live-сигнала (Redis pub/sub, API_CONTRACT §8 «Live-публикация»). Вызывается только после коммита
   * (результаты движка возвращаются после транзакций). Ошибка публикации не ломает тик. Нет — не публикуем.
   */
  publishLive?: (msg: LiveUpdateMessage) => Promise<unknown>;
}

export interface TickResult {
  locked: LockResult[];
  settled: SettleResult[];
}

/**
 * Тик: закрыть раунды с `lockAt <= Clock.now()` → LOCKED, затем рассчитать готовые раунды.
 * Идемпотентен: повторный запуск не меняет итог. Ошибка одного раунда не останавливает остальные.
 */
export async function runTick(deps: WorkerDeps): Promise<TickResult> {
  await deps.refreshClock?.();
  const log = deps.log ?? (() => {});
  const onError = (roundId: string, e: unknown) => log(`round ${roundId} failed`, e);
  const locked = await lockDueRounds(deps.db, deps.clock, onError);
  const settled = await settleReadyRounds(deps.db, onError);
  if (locked.length || settled.length)
    log(`tick: locked=${locked.length} settled=${settled.length}`);
  // Идемпотентность: SKIPPED-результаты (повторный тик) ничего не меняли — сигналов не порождают.
  const changedRounds = [
    ...locked.filter((r) => r.outcome === 'LOCKED').map((r) => r.roundId),
    ...settled.filter((r) => r.outcome === 'SETTLED').map((r) => r.roundId),
  ];
  await publishForRounds(deps, changedRounds);
  return { locked, settled };
}

/** Синк матчей. Без провайдера — no-op. На fake-провайдере (staging/preview) создаёт матчи из Redis. */
export async function runSync(deps: WorkerDeps): Promise<SyncResult | null> {
  if (!deps.provider) return null;
  await deps.refreshClock?.();
  const res = await runSyncIteration(deps.db, deps.provider, deps.clock, {
    createFromWindow: isSimulatorEnabled(deps.appEnv),
  });
  // Матчи без изменений (`matchIds` включает и их) сигнала не требуют.
  if (res.created > 0 || res.updated > 0) await publishForMatches(deps, res.matchIds);
  return res;
}

async function safePublish(deps: WorkerDeps, msg: LiveUpdateMessage): Promise<void> {
  try {
    await deps.publishLive?.(msg);
  } catch (e) {
    deps.log?.('live publish failed', e);
  }
}

async function publishForRounds(deps: WorkerDeps, roundIds: string[]): Promise<void> {
  if (!deps.publishLive || roundIds.length === 0) return;
  try {
    const rows = await deps.db.round.findMany({
      where: { id: { in: roundIds } },
      select: { tournamentId: true },
    });
    for (const tid of new Set(rows.map((r) => r.tournamentId)))
      await safePublish(deps, { tournamentId: tid, kind: 'round' });
  } catch (e) {
    deps.log?.('live publish failed', e);
  }
}

async function publishForMatches(deps: WorkerDeps, matchIds: string[]): Promise<void> {
  if (!deps.publishLive || matchIds.length === 0) return;
  try {
    const rows = await deps.db.match.findMany({
      where: { id: { in: matchIds }, roundId: { not: null } },
      select: { id: true, round: { select: { tournamentId: true } } },
    });
    const byTournament = new Map<string, string[]>();
    for (const m of rows)
      if (m.round)
        byTournament.set(m.round.tournamentId, [
          ...(byTournament.get(m.round.tournamentId) ?? []),
          m.id,
        ]);
    for (const [tournamentId, ids] of byTournament)
      await safePublish(deps, { tournamentId, kind: 'match', matchIds: ids });
  } catch (e) {
    deps.log?.('live publish failed', e);
  }
}

export async function processJob(
  deps: WorkerDeps,
  job: Pick<Job, 'name' | 'id'>,
): Promise<TickResult | SyncResult | null | undefined> {
  if (job.name === SYNC_JOB) return runSync(deps);
  if (job.name === TICK_JOB) return runTick(deps);
  deps.log?.(`unknown job ${job.name}`);
  return undefined;
}
