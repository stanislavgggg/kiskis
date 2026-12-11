/** Очередь BullMQ воркера (общая для web-симулятора и worker). */
export const TICK_QUEUE = 'tick';
/** Закрытие приёма и расчёт раундов (также ставится симулятором при сдвиге времени). */
export const TICK_JOB = 'tick';
/** Синк матчей из SportsProvider. */
export const SYNC_JOB = 'sync';
