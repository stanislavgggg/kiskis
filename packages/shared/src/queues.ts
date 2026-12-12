/** Очередь BullMQ воркера (общая для web-симулятора и worker). */
export const TICK_QUEUE = 'tick';
/** Закрытие приёма и расчёт раундов (также ставится симулятором при сдвиге времени). */
export const TICK_JOB = 'tick';
/** Синк матчей из SportsProvider. */
export const SYNC_JOB = 'sync';
/** Ежедневный импорт матчей tracked-соревнований (GGG-117): 03:00 UTC + догоняющий запуск при старте. */
export const COMPETITIONS_IMPORT_JOB = 'competitions-import';
/** «Синхронизировать сейчас» для одного соревнования через воркер: `data: { competitionId }`. */
export const COMPETITION_SYNC_NOW_JOB = 'competition-sync-now';
/** Расписание ежедневного импорта (cron, UTC). */
export const COMPETITIONS_IMPORT_CRON = '0 3 * * *';
