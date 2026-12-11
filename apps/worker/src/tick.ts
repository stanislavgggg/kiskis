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
import { isSimulatorEnabled, type AppEnv, type Clock } from '@kiskis/shared';

export const TICK_QUEUE = 'tick';
/** Закрытие приёма и расчёт раундов (также ставится симулятором при сдвиге времени). */
export const TICK_JOB = 'tick';
/** Синк матчей из SportsProvider. */
export const SYNC_JOB = 'sync';

export interface WorkerDeps {
  db: Db;
  /** Единственный источник времени. Перед тиком вызывается `refreshClock` (OffsetClock читает Redis). */
  clock: Clock;
  refreshClock?: () => Promise<unknown>;
  appEnv: AppEnv;
  /** `null` — провайдер не настроен (нет API_SPORTS_KEY вне staging/preview): синк отключён. */
  provider: SportsProvider | null;
  log?: (msg: string, extra?: unknown) => void;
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
  return { locked, settled };
}

/** Синк матчей. Без провайдера — no-op. На fake-провайдере (staging/preview) создаёт матчи из Redis. */
export async function runSync(deps: WorkerDeps): Promise<SyncResult | null> {
  if (!deps.provider) return null;
  await deps.refreshClock?.();
  return runSyncIteration(deps.db, deps.provider, deps.clock, {
    createFromWindow: isSimulatorEnabled(deps.appEnv),
  });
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
