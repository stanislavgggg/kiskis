import { Queue, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { loadConfig } from '@kiskis/shared';
import { TICK_QUEUE, processTick } from './tick';

const config = loadConfig();
const connection = new Redis(config.REDIS_URL, { maxRetriesPerRequest: null });

const queue = new Queue(TICK_QUEUE, { connection });
const worker = new Worker(TICK_QUEUE, processTick, { connection });

console.log(`worker started (APP_ENV=${config.APP_ENV})`);

async function shutdown() {
  await worker.close();
  await queue.close();
  connection.disconnect();
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
