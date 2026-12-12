import { Queue, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { getPrisma } from '@kiskis/db';
import { DbQuotaGate, createSportsProvider } from '@kiskis/engine';
import { COMPETITIONS_IMPORT_CRON, OffsetClock, createClock, loadConfig } from '@kiskis/shared';
import {
  COMPETITIONS_IMPORT_JOB,
  SYNC_JOB,
  TICK_JOB,
  TICK_QUEUE,
  onWorkerStart,
  processJob,
  type WorkerDeps,
} from './tick';

const config = loadConfig();
const connection = new Redis(config.REDIS_URL, { maxRetriesPerRequest: null });

const clock = createClock(config.APP_ENV, connection);
const db = getPrisma();
const provider = createSportsProvider({
  appEnv: config.APP_ENV,
  apiKey: config.API_SPORTS_KEY,
  store: connection,
  // Каждый запрос к провайдеру проходит через дневной счётчик квоты (API_CONTRACT §8).
  quota: new DbQuotaGate(db, clock, {
    budget: config.API_SPORTS_DAILY_BUDGET,
    reserve: config.API_SPORTS_QUOTA_RESERVE,
  }),
});

const deps: WorkerDeps = {
  db,
  clock,
  refreshClock: clock instanceof OffsetClock ? () => clock.refresh() : undefined,
  appEnv: config.APP_ENV,
  provider,
  log: (msg, extra) => console.log(`[worker] ${msg}`, extra ?? ''),
};

const TICK_EVERY_MS = 30_000;
const SYNC_EVERY_MS = 5 * 60_000;

const queue = new Queue(TICK_QUEUE, { connection });
// Повторяемые job'ы (идемпотентные upsert'ы расписания). Один воркер, concurrency 1 — тики не пересекаются.
await queue.upsertJobScheduler('tick-schedule', { every: TICK_EVERY_MS }, { name: TICK_JOB });
if (provider) {
  await queue.upsertJobScheduler('sync-schedule', { every: SYNC_EVERY_MS }, { name: SYNC_JOB });
  // Ежедневный импорт tracked-соревнований: 03:00 UTC реального времени (окно и «сегодня» — по Clock).
  await queue.upsertJobScheduler(
    'competitions-import-schedule',
    { pattern: COMPETITIONS_IMPORT_CRON, tz: 'UTC' },
    { name: COMPETITIONS_IMPORT_JOB },
  );
  // Набор по умолчанию + догоняющий запуск: пропущенный из-за простоя запуск в 03:00 не ждёт сутки.
  if (await onWorkerStart(deps)) {
    await queue.add(COMPETITIONS_IMPORT_JOB, {}, { removeOnComplete: true, removeOnFail: 100 });
  }
} else {
  console.warn('[worker] SportsProvider not configured (API_SPORTS_KEY missing): sync disabled');
}

const worker = new Worker(TICK_QUEUE, (job) => processJob(deps, job), {
  connection,
  concurrency: 1,
});
worker.on('failed', (job, err) => console.error(`[worker] job ${job?.name} failed`, err));

console.log(`worker started (APP_ENV=${config.APP_ENV})`);

async function shutdown() {
  await worker.close();
  await queue.close();
  connection.disconnect();
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
