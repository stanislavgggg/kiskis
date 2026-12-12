import type { Job } from 'bullmq';
import {
  bootstrapDefaultCompetitions,
  lockDueRounds,
  needsCompetitionsCatchUp,
  runCompetitionsImport,
  runSyncIteration,
  syncCompetition,
  type CompetitionImportItem,
  settleReadyRounds,
  type Db,
  type LockResult,
  type SettleResult,
  type SportsProvider,
  type SyncResult,
} from '@kiskis/engine';
import {
  COMPETITIONS_IMPORT_JOB,
  COMPETITION_SYNC_NOW_JOB,
  SYNC_JOB,
  TICK_JOB,
  TICK_QUEUE,
  isSimulatorEnabled,
  type AppEnv,
  type Clock,
} from '@kiskis/shared';

export { COMPETITIONS_IMPORT_JOB, COMPETITION_SYNC_NOW_JOB, SYNC_JOB, TICK_JOB, TICK_QUEUE };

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

/**
 * Синк матчей. Без провайдера — no-op. На fake-провайдере (staging/preview) создаёт матчи без соревнования из Redis.
 * Исчерпание квоты прерывает итерацию (`quotaExhausted`) — пишем в лог и ждём следующего тика.
 */
export async function runSync(deps: WorkerDeps): Promise<SyncResult | null> {
  if (!deps.provider) return null;
  await deps.refreshClock?.();
  const res = await runSyncIteration(deps.db, deps.provider, deps.clock, {
    createFromWindow: isSimulatorEnabled(deps.appEnv),
    trigger: 'LIVE_SYNC',
  });
  if (res.quotaExhausted) deps.log?.('sync skipped: provider quota exhausted');
  return res;
}

/** Ежедневный импорт матчей tracked-соревнований (SPEC §10.3). Идемпотентен; админ-журнал не пишет. */
export async function runCompetitionsImportJob(
  deps: WorkerDeps,
): Promise<CompetitionImportItem[] | null> {
  if (!deps.provider) return null;
  await deps.refreshClock?.();
  const res = await runCompetitionsImport(deps.db, deps.provider, deps.clock, 'DAILY_IMPORT');
  const created = res.reduce((n, r) => n + r.created, 0);
  const failed = res.filter((r) => r.error).length;
  deps.log?.(`competitions import: competitions=${res.length} created=${created} failed=${failed}`);
  return res;
}

/** «Синхронизировать сейчас» для одного соревнования (тот же код, что ежедневный импорт и admin API). */
export async function runCompetitionSyncNow(
  deps: WorkerDeps,
  competitionId: string,
): Promise<SyncResult | null> {
  if (!deps.provider) return null;
  await deps.refreshClock?.();
  const comp = await deps.db.competition.findUnique({ where: { id: competitionId } });
  if (!comp) return null;
  return syncCompetition(deps.db, deps.provider, deps.clock, comp, {
    trigger: 'COMPETITION_SYNC',
  });
}

/**
 * Старт воркера: набор соревнований по умолчанию (create-only, без запросов к провайдеру) и догоняющий запуск
 * ежедневного импорта. Возвращает `true`, если импорт нужно поставить в очередь сразу.
 */
export async function onWorkerStart(deps: WorkerDeps): Promise<boolean> {
  if (!deps.provider) return false;
  await deps.refreshClock?.();
  const created = await bootstrapDefaultCompetitions(deps.db, deps.provider);
  if (created > 0) deps.log?.(`default competitions created: ${created}`);
  return needsCompetitionsCatchUp(deps.db, deps.provider, deps.clock);
}

export async function processJob(
  deps: WorkerDeps,
  job: Pick<Job, 'name' | 'id'> & { data?: unknown },
): Promise<TickResult | SyncResult | CompetitionImportItem[] | null | undefined> {
  if (job.name === SYNC_JOB) return runSync(deps);
  if (job.name === TICK_JOB) return runTick(deps);
  if (job.name === COMPETITIONS_IMPORT_JOB) return runCompetitionsImportJob(deps);
  if (job.name === COMPETITION_SYNC_NOW_JOB) {
    const id = (job.data as { competitionId?: unknown } | undefined)?.competitionId;
    if (typeof id !== 'string') {
      deps.log?.('competition-sync-now: competitionId is required');
      return null;
    }
    return runCompetitionSyncNow(deps, id);
  }
  deps.log?.(`unknown job ${job.name}`);
  return undefined;
}
