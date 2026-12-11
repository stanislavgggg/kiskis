import type { Job } from 'bullmq';

export const TICK_QUEUE = 'tick';

/** Заглушка: продуктовой логики (lockAt, расчёт раунда, синк) пока нет. */
export async function processTick(_job: Pick<Job, 'name' | 'id'>): Promise<void> {
  // no-op
}
