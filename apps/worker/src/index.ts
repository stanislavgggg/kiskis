import { Queue, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { getPrisma } from '@kiskis/db';
import { createSportsProvider } from '@kiskis/engine';
import { OffsetClock, createClock, loadConfig, publishLiveMessage } from '@kiskis/shared';
import { SYNC_JOB, TICK_JOB, TICK_QUEUE, processJob, type WorkerDeps } from './tick';

const config = loadConfig();
const connection = new Redis(config.REDIS_URL, { maxRetriesPerRequest: null });

const clock = createClock(config.APP_ENV, connection);
const provider = createSportsProvider({
  appEnv: config.APP_ENV,
  apiKey: config.API_SPORTS_KEY,
  store: connection,
});

const deps: WorkerDeps = {
  db: getPrisma(),
  clock,
  refreshClock: clock instanceof OffsetClock ? () => clock.refresh() : undefined,
  appEnv: config.APP_ENV,
  provider,
  log: (msg, extra) => console.log(`[worker] ${msg}`, extra ?? ''),
  publishLive: (msg) => publishLiveMessage(connection, msg),
};

const TICK_EVERY_MS = 30_000;
const SYNC_EVERY_MS = 5 * 60_000;

const queue = new Queue(TICK_QUEUE, { connection });
// Повторяемые job'ы (идемпотентные upsert'ы расписания). Один воркер, concurrency 1 — тики не пересекаются.
await queue.upsertJobScheduler('tick-schedule', { every: TICK_EVERY_MS }, { name: TICK_JOB });
if (provider) {
  await queue.upsertJobScheduler('sync-schedule', { every: SYNC_EVERY_MS }, { name: SYNC_JOB });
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
