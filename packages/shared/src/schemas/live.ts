import { z } from 'zod';
import {
  eliminationReasonSchema,
  entryStatusSchema,
  isoDate,
  matchSourceSchema,
  matchStatusSchema,
  moneyString,
  paginationQuerySchema,
  pickSchema,
  roundStatusSchema,
  sportSchema,
  tournamentStatusSchema,
} from './common';

// Live, сетка турнира, мастер турнира и прогресс раундов (SPEC §11, API_CONTRACT §2.1 и §6
// «Мастер турнира и прогресс раундов», GGG-164). Всё вычисляется по Clock.now(); схема БД не меняется.

// ---------- Константы ----------
/** Тайминги live (SPEC §11.1). */
export const LIVE_TIMING = {
  /** Событие `ping` с `serverNow` — раз в N секунд. */
  pingSeconds: 15,
  /** Fallback: опрос `GET .../grid` раз в N секунд. */
  pollSeconds: 15,
  /** Сервер закрывает поток не позже чем через N секунд (клиент переподключается). */
  streamMaxSeconds: 600,
  /** Значение `retry:` в потоке SSE, мс. */
  retryMs: 3000,
  /** События одного турнира объединяются в окне N мс. */
  debounceMs: 1000,
  /** Нет первого события за N секунд после открытия — fallback. */
  firstEventTimeoutSeconds: 10,
  /** Нет событий (в т.ч. `ping`) дольше N секунд — поток считается мёртвым. */
  staleAfterSeconds: 45,
  /** Столько подряд ошибок подключения — fallback на polling. */
  fallbackAfterFailures: 3,
  /** В режиме polling пробовать SSE снова через N секунд. */
  sseRetryAfterFallbackSeconds: 300,
  /** Максимальная задержка доставки изменения через SSE после коммита, с (приёмка). */
  maxDeliverySeconds: 5,
} as const;

/** Лимиты одновременных потоков SSE (API_CONTRACT §2.1 «Поток», п.7); сверх — 429 TOO_MANY_STREAMS. */
export const LIVE_LIMITS = {
  maxStreamsPerIp: 5,
  maxStreamsPerProcess: 2000,
} as const;

/** Каналы Redis pub/sub (API_CONTRACT §8 «Live-публикация»). */
export const LIVE_CHANNEL_PREFIX = 'live:tournament:';
export const LIVE_CHANNEL_ALL = 'live:all';
export function liveTournamentChannel(tournamentId: string): string {
  return `${LIVE_CHANNEL_PREFIX}${tournamentId}`;
}

/** Блокер `LOCK_PENDING` дольше N минут — подсказка «проверить воркер» (SPEC §11.5). */
export const LOCK_PENDING_WARN_MINUTES = 5;
/** Предупреждение готовности: до первого `lockAt` меньше N минут (SPEC §11.4 п.3). */
export const READINESS_FIRST_LOCK_MIN_MINUTES = 60;

// ---------- Перечисления ----------
/** Фаза раунда (SPEC §11.2 п.3). */
export const roundPhaseSchema = z.enum(['OPEN', 'ON_HOLD', 'CLOSED', 'SETTLED']);
export type RoundPhase = z.infer<typeof roundPhaseSchema>;

/** Причина паузы раунда (`needsAdminDecision = true`), SPEC §11.3. */
export const roundHoldReasonSchema = z.enum(['ALL_CANCELLED', 'MATCH_MOVED']);
export type RoundHoldReason = z.infer<typeof roundHoldReasonSchema>;

/** Мой исход по матчу (SPEC §11.2 п.4). */
export const myMatchOutcomeSchema = z.enum([
  'CORRECT',
  'WRONG',
  'MISSED',
  'VOID',
  'PENDING',
  'OPEN',
  'NOT_IN_PLAY',
]);
export type MyMatchOutcome = z.infer<typeof myMatchOutcomeSchema>;

/** Мой итог раунда (SPEC §11.2 п.5). */
export const myRoundResultSchema = z.enum([
  'PENDING',
  'SURVIVED',
  'ELIMINATED',
  'WON',
  'BANNED',
  'OUT',
]);
export type MyRoundResult = z.infer<typeof myRoundResultSchema>;

// ---------- Чистые функции правил (unit-тесты Vitest, AGENTS.md §8 п.1) ----------
export interface RoundPhaseInput {
  status: z.infer<typeof roundStatusSchema>;
  lockAt: Date;
  needsAdminDecision: boolean;
  /** Статус турнира раунда: у FINISHED не рассчитанный раунд — CLOSED, приём закрыт (SPEC §11.2 п.3). */
  tournamentStatus: z.infer<typeof tournamentStatusSchema>;
}

/** Фаза раунда по `Clock.now()` (SPEC §11.2 п.3). */
export function computeRoundPhase(r: RoundPhaseInput, now: Date): RoundPhase {
  if (r.status === 'SETTLED') return 'SETTLED';
  if (r.tournamentStatus === 'FINISHED') return 'CLOSED';
  if (r.needsAdminDecision) return 'ON_HOLD';
  if (r.status === 'PENDING' && now.getTime() < r.lockAt.getTime()) return 'OPEN';
  return 'CLOSED';
}

/** Приём прогнозов открыт (правило §3 п.2 контракта; пауза его не закрывает; у FINISHED — закрыт). */
export function arePicksOpen(r: RoundPhaseInput, now: Date): boolean {
  if (r.tournamentStatus === 'FINISHED') return false;
  return r.status === 'PENDING' && now.getTime() < r.lockAt.getTime();
}

/**
 * Пики других игроков раскрыты: `now >= lockAt` и раунд не на паузе (SPEC §11.2 п.7);
 * у FINISHED — всегда (копировать уже нечего). Пауза после `lockAt` снова скрывает — осознанно.
 */
export function arePicksRevealed(r: RoundPhaseInput, now: Date): boolean {
  if (r.tournamentStatus === 'FINISHED') return true;
  return now.getTime() >= r.lockAt.getTime() && !r.needsAdminDecision;
}

/** Блокеры раунда вычисляются только у турниров OPEN/RUNNING (DRAFT — см. готовность, FINISHED — нечего ждать). */
export function roundBlockersApply(
  tournamentStatus: z.infer<typeof tournamentStatusSchema>,
): boolean {
  return tournamentStatus === 'OPEN' || tournamentStatus === 'RUNNING';
}

/** Причина паузы: все матчи отменены → ALL_CANCELLED, иначе MATCH_MOVED; нет паузы → null. */
export function computeHoldReason(
  needsAdminDecision: boolean,
  matchStatuses: ReadonlyArray<z.infer<typeof matchStatusSchema>>,
): RoundHoldReason | null {
  if (!needsAdminDecision) return null;
  return matchStatuses.length > 0 && matchStatuses.every((s) => s === 'CANCELLED')
    ? 'ALL_CANCELLED'
    : 'MATCH_MOVED';
}

export interface MyRoundResultInput {
  entry: {
    status: z.infer<typeof entryStatusSchema>;
    eliminatedInRound: number | null;
    eliminationReason: z.infer<typeof eliminationReasonSchema> | null;
  };
  round: { index: number; status: z.infer<typeof roundStatusSchema> };
  /** index последнего SETTLED-раунда турнира; null — таких нет. */
  lastSettledIndex: number | null;
}

/** Мой итог раунда (SPEC §11.2 п.5, API_CONTRACT §2.1 «my»). */
export function computeMyRoundResult({
  entry,
  round,
  lastSettledIndex,
}: MyRoundResultInput): MyRoundResult {
  const settled = round.status === 'SETTLED';
  if (entry.status === 'ELIMINATED') {
    if (entry.eliminatedInRound === null || entry.eliminatedInRound < round.index) return 'OUT';
    if (entry.eliminatedInRound === round.index) {
      return entry.eliminationReason === 'BAN' ? 'BANNED' : 'ELIMINATED';
    }
  }
  if (entry.status === 'WINNER') {
    if (!settled) return 'OUT';
    return round.index === lastSettledIndex ? 'WON' : 'SURVIVED';
  }
  return settled ? 'SURVIVED' : 'PENDING';
}

export interface MyMatchOutcomeInput {
  roundResult: MyRoundResult;
  picksOpen: boolean;
  match: { status: z.infer<typeof matchStatusSchema>; winner: z.infer<typeof pickSchema> | null };
  pick: z.infer<typeof pickSchema> | null;
}

/** Мой исход по матчу (SPEC §11.2 п.4). Живой счёт исход не решает — только FINISHED. */
export function computeMyMatchOutcome({
  roundResult,
  picksOpen,
  match,
  pick,
}: MyMatchOutcomeInput): MyMatchOutcome {
  if (roundResult === 'OUT') return 'NOT_IN_PLAY';
  if (match.status === 'CANCELLED') return 'VOID';
  if (pick !== null) {
    if (match.status !== 'FINISHED') return 'PENDING';
    return pick === match.winner ? 'CORRECT' : 'WRONG';
  }
  if (picksOpen) return 'OPEN';
  return roundResult === 'BANNED' ? 'NOT_IN_PLAY' : 'MISSED';
}

// ---------- Игрок: сетка турнира GET /api/tournaments/:id/grid ----------
export const gridCompetitionSchema = z.object({
  id: z.string(),
  name: z.string(),
  type: z.enum(['LEAGUE', 'CUP']),
  country: z.string().nullable(),
  logoUrl: z.string().nullable(),
});

/** Распределение прогнозов на матч. До раскрытия — только `total`, остальное null. */
export const gridPicksSchema = z
  .object({
    revealed: z.boolean(),
    total: z.number().int().min(0),
    HOME: z.number().int().min(0).nullable(),
    DRAW: z.number().int().min(0).nullable(),
    AWAY: z.number().int().min(0).nullable(),
  })
  .strict()
  .refine(
    (p) =>
      p.revealed
        ? p.HOME !== null && p.DRAW !== null && p.AWAY !== null
        : p.HOME === null && p.DRAW === null && p.AWAY === null,
    { message: 'distribution must be null until revealed' },
  );

export const gridMatchSchema = z
  .object({
    id: z.string(),
    sport: sportSchema,
    /** Включая CANCELLED (в отличие от §4.1). */
    status: matchStatusSchema,
    startsAt: isoDate,
    /** Исходное время до первого переноса; null — не переносился. */
    originalStartsAt: isoDate.nullable(),
    /** Competition.name, если матч привязан к соревнованию, иначе Match.league. */
    league: z.string(),
    competition: gridCompetitionSchema.nullable(),
    stage: z.string().nullable(),
    venue: z.string().nullable(),
    home: z.string(),
    away: z.string(),
    homeLogoUrl: z.string().nullable(),
    awayLogoUrl: z.string().nullable(),
    /** SCHEDULED/CANCELLED — null; LIVE — текущий, если синк записал; FINISHED — итоговый (может быть null). */
    homeScore: z.number().int().nullable(),
    awayScore: z.number().int().nullable(),
    /** Только у FINISHED. */
    winner: pickSchema.nullable(),
    picks: gridPicksSchema,
  })
  // strict: provider*, overridden*, PII в ответе игроку — ошибка схемы.
  .strict();
export type GridMatch = z.infer<typeof gridMatchSchema>;

export const gridRoundSchema = z
  .object({
    id: z.string(),
    index: z.number().int(),
    status: roundStatusSchema,
    phase: roundPhaseSchema,
    holdReason: roundHoldReasonSchema.nullable(),
    lockAt: isoDate,
    postponedAt: isoDate.nullable(),
    picksOpen: z.boolean(),
    picksRevealed: z.boolean(),
    /** Матчи раунда (вкл. отменённые), startsAt ↑, id ↑. */
    matches: z.array(gridMatchSchema).max(5),
    /** Только у SETTLED, иначе null (определения — API_CONTRACT §2.1). */
    survivedCount: z.number().int().min(0).nullable(),
    eliminatedCount: z.number().int().min(0).nullable(),
    bannedCount: z.number().int().min(0).nullable(),
  })
  .strict();
export type GridRound = z.infer<typeof gridRoundSchema>;

export const gridMyMatchSchema = z
  .object({
    matchId: z.string(),
    pick: pickSchema.nullable(),
    skillScore: z.string().nullable(),
    outcome: myMatchOutcomeSchema,
  })
  .strict();
export const gridMyRoundSchema = z
  .object({
    roundId: z.string(),
    result: myRoundResultSchema,
    matches: z.array(gridMyMatchSchema),
  })
  .strict();
export const gridMySchema = z
  .object({
    status: entryStatusSchema,
    eliminatedInRound: z.number().int().nullable(),
    eliminationReason: eliminationReasonSchema.nullable(),
    rounds: z.array(gridMyRoundSchema),
  })
  .strict();
export type GridMy = z.infer<typeof gridMySchema>;

export const tournamentGridResponseSchema = z
  .object({
    serverNow: isoDate,
    tournament: z
      .object({
        id: z.string(),
        slug: z.string(),
        name: z.string(),
        sport: sportSchema,
        status: z.enum(['OPEN', 'RUNNING', 'FINISHED']),
        prizePool: moneyString,
        asset: z.literal('USDT'),
        aliveCount: z.number().int().min(0),
        totalCount: z.number().int().min(0),
        /** id раунда с минимальным index в PENDING/LOCKED; null — нет. */
        currentRoundId: z.string().nullable(),
        winners: z.array(z.object({ publicName: z.string() }).strict()),
      })
      .strict(),
    rounds: z.array(gridRoundSchema),
    /** null — нет сессии или нет участия в турнире. */
    my: gridMySchema.nullable(),
  })
  .strict();
export type TournamentGridResponse = z.infer<typeof tournamentGridResponseSchema>;

// ---------- Игрок: пики других GET /api/tournaments/:id/rounds/:roundId/picks ----------
export const roundPicksQuerySchema = paginationQuerySchema.strict();
export const roundPicksRowSchema = z
  .object({
    publicName: z.string(),
    isMe: z.boolean(),
    result: myRoundResultSchema,
    picks: z.array(z.object({ matchId: z.string(), pick: pickSchema.nullable() }).strict()),
  })
  // strict: userId / entryId / email в списке — ошибка схемы.
  .strict();
export const roundPicksResponseSchema = z
  .object({
    roundId: z.string(),
    revealed: z.boolean(),
    /** Пики раскрываются в lockAt (если раунд не на паузе). */
    revealAt: isoDate,
    items: z.array(roundPicksRowSchema),
    nextCursor: z.string().nullable(),
  })
  .strict()
  .refine((r) => r.revealed || (r.items.length === 0 && r.nextCursor === null), {
    message: 'items must be empty until revealed',
  });
export type RoundPicksResponse = z.infer<typeof roundPicksResponseSchema>;

// ---------- Игрок: поток SSE GET /api/tournaments/:id/live ----------
export const LIVE_EVENT_TYPES = ['snapshot', 'match', 'tournament', 'ping'] as const;
export const liveEventTypeSchema = z.enum(LIVE_EVENT_TYPES);
export type LiveEventType = z.infer<typeof liveEventTypeSchema>;

/** `event: snapshot` — полный снимок, тот же, что GET .../grid. */
export const liveSnapshotEventSchema = tournamentGridResponseSchema;
/** `event: match` — изменился матч, состояние раунда не изменилось. */
export const liveMatchEventSchema = z
  .object({
    serverNow: isoDate,
    roundId: z.string(),
    match: gridMatchSchema,
    /** Мой пик и исход по матчу; null — нет участия. */
    my: gridMyMatchSchema.nullable(),
  })
  .strict();
/** `event: tournament` — изменились только счётчики участий (вступление). */
export const liveTournamentEventSchema = z
  .object({
    serverNow: isoDate,
    aliveCount: z.number().int().min(0),
    totalCount: z.number().int().min(0),
  })
  .strict();
/** `event: ping` — раз в LIVE_TIMING.pingSeconds. */
export const livePingEventSchema = z.object({ serverNow: isoDate }).strict();

export const LIVE_EVENT_DATA_SCHEMAS = {
  snapshot: liveSnapshotEventSchema,
  match: liveMatchEventSchema,
  tournament: liveTournamentEventSchema,
  ping: livePingEventSchema,
} as const;

/** Сообщение Redis pub/sub (не HTTP): что изменилось. Данные клиенту сервер читает из БД сам. */
export const liveUpdateMessageSchema = z
  .object({
    /** null — широковещательно (канал live:all, напр. сдвиг часов симулятора). */
    tournamentId: z.string().nullable(),
    kind: z.enum(['match', 'round', 'tournament', 'entries', 'clock']),
    matchIds: z.array(z.string()).optional(),
  })
  .strict();
export type LiveUpdateMessage = z.infer<typeof liveUpdateMessageSchema>;

// ---------- Админ: готовность и публикация ----------
export const READINESS_BLOCKERS = [
  'NO_ROUNDS',
  'ROUND_NO_MATCHES',
  'ROUND_LOCK_IN_PAST',
  'ROUND_LOCK_AFTER_KICKOFF',
  'ROUND_MATCH_NOT_PREDICTABLE',
  'ROUND_SPORT_MISMATCH',
  'ROUND_ON_HOLD',
] as const;
export const READINESS_WARNINGS = [
  'PRIZE_POOL_ZERO',
  'END_BEFORE_LAST_MATCH',
  'ROUND_ORDER',
  'FIRST_LOCK_SOON',
] as const;
export const readinessBlockerSchema = z.enum(READINESS_BLOCKERS);
export const readinessWarningSchema = z.enum(READINESS_WARNINGS);

export const readinessIssueSchema = <T extends z.ZodTypeAny>(code: T) =>
  z
    .object({
      code,
      roundId: z.string().nullable(),
      matchId: z.string().nullable(),
    })
    .strict();

export const tournamentReadinessResponseSchema = z
  .object({
    tournamentId: z.string(),
    status: tournamentStatusSchema,
    /** true — блокеров нет и статус DRAFT. */
    ready: z.boolean(),
    blockers: z.array(readinessIssueSchema(readinessBlockerSchema)),
    warnings: z.array(readinessIssueSchema(readinessWarningSchema)),
  })
  .strict();
export type TournamentReadinessResponse = z.infer<typeof tournamentReadinessResponseSchema>;

/** POST /api/admin/tournaments/:id/publish — тело пустое (`{}` или без тела). */
export const adminTournamentPublishBodySchema = z.object({}).strict();

/** DELETE /api/admin/rounds/:roundId — ответ: оставшиеся раунды турнира (index ↑). */
export const adminRoundDeleteResponseSchema = z.object({
  rounds: z.array(
    z.object({
      id: z.string(),
      tournamentId: z.string(),
      index: z.number().int(),
      lockAt: isoDate,
      status: roundStatusSchema,
      needsAdminDecision: z.boolean(),
      postponedAt: isoDate.nullable(),
      matchIds: z.array(z.string()),
    }),
  ),
});

// ---------- Админ: прогресс GET /api/admin/tournaments/:id/progress ----------
export const ROUND_BLOCKERS = [
  'ON_HOLD_ALL_CANCELLED',
  'ON_HOLD_MATCH_MOVED',
  'LOCK_PENDING',
  'MATCH_NOT_STARTED',
  'MATCH_IN_PROGRESS',
  'MATCH_RESULT_OVERDUE',
  'MATCH_PROVIDER_POSTPONED',
  'SETTLE_PENDING',
] as const;
export const roundBlockerCodeSchema = z.enum(ROUND_BLOCKERS);
export type RoundBlockerCode = z.infer<typeof roundBlockerCodeSchema>;

export const TOURNAMENT_BLOCKERS = ['NO_ROUNDS', 'NO_OPEN_ROUNDS'] as const;
export const tournamentBlockerCodeSchema = z.enum(TOURNAMENT_BLOCKERS);

/**
 * Причины очереди «Требует внимания» (API_CONTRACT §6 «Match Center»). Значения совпадают с
 * `attentionReasonSchema` GGG-121; после его мержа Backend заменяет эту копию импортом.
 */
const progressAttentionReasonSchema = z.enum([
  'RESULT_OVERDUE',
  'PROVIDER_POSTPONED',
  'PROVIDER_MISMATCH',
  'CANCELLED_IN_ACTIVE_ROUND',
  'ROUND_NEEDS_DECISION',
]);

export const progressMatchSchema = z.object({
  id: z.string(),
  sport: sportSchema,
  league: z.string(),
  home: z.string(),
  away: z.string(),
  homeLogoUrl: z.string().nullable(),
  awayLogoUrl: z.string().nullable(),
  startsAt: isoDate,
  originalStartsAt: isoDate.nullable(),
  status: matchStatusSchema,
  winner: pickSchema.nullable(),
  homeScore: z.number().int().nullable(),
  awayScore: z.number().int().nullable(),
  source: matchSourceSchema,
  overriddenAt: isoDate.nullable(),
  providerSyncedAt: isoDate.nullable(),
  attentionReasons: z.array(progressAttentionReasonSchema),
  /** Учитываемые прогнозы (как карточка матча §6), без идентификаторов игроков. */
  predictions: z.object({
    total: z.number().int().min(0),
    HOME: z.number().int().min(0),
    DRAW: z.number().int().min(0),
    AWAY: z.number().int().min(0),
  }),
});

export const progressRoundSchema = z.object({
  id: z.string(),
  index: z.number().int(),
  status: roundStatusSchema,
  phase: roundPhaseSchema,
  holdReason: roundHoldReasonSchema.nullable(),
  lockAt: isoDate,
  postponedAt: isoDate.nullable(),
  needsAdminDecision: z.boolean(),
  matches: z.array(progressMatchSchema).max(5),
  counts: z.object({
    /** Участия «в игре» в этом раунде (API_CONTRACT §2.1, inPlay). */
    inPlay: z.number().int().min(0),
    /** Из inPlay: есть прогноз на каждый не отменённый матч раунда. */
    picksComplete: z.number().int().min(0),
    /** inPlay − picksComplete (до lockAt — кто выбудет за пропуск). */
    picksMissing: z.number().int().min(0),
    survived: z.number().int().min(0).nullable(),
    eliminated: z.number().int().min(0).nullable(),
    banned: z.number().int().min(0).nullable(),
  }),
  blockers: z.array(z.object({ code: roundBlockerCodeSchema, matchId: z.string().nullable() })),
});

export const adminTournamentProgressResponseSchema = z.object({
  serverNow: isoDate,
  tournament: z.object({
    id: z.string(),
    slug: z.string(),
    name: z.string(),
    sport: sportSchema,
    status: tournamentStatusSchema,
    prizePool: moneyString,
    prizePerWinner: moneyString.nullable(),
    asset: z.literal('USDT'),
    startAt: isoDate,
    endAt: isoDate,
    aliveCount: z.number().int().min(0),
    totalCount: z.number().int().min(0),
    currentRoundId: z.string().nullable(),
    /** Ручной RUNNING → FINISHED сейчас разрешён (нет раунда LOCKED без паузы). */
    canFinish: z.boolean(),
  }),
  blockers: z.array(z.object({ code: tournamentBlockerCodeSchema })),
  rounds: z.array(progressRoundSchema),
  /** Только у FINISHED, иначе null. Выплаты — только вручную (Payouts Queue). */
  settlement: z
    .object({
      winners: z.array(
        z.object({
          publicName: z.string(),
          walletSet: z.boolean(),
          payoutStatus: z.enum(['PENDING', 'PAID']).nullable(),
        }),
      ),
      prizePerWinner: moneyString.nullable(),
      asset: z.literal('USDT'),
      payoutsPending: z.number().int().min(0),
      payoutsPaid: z.number().int().min(0),
      winnersWithoutWallet: z.number().int().min(0),
    })
    .nullable(),
});
export type AdminTournamentProgressResponse = z.infer<typeof adminTournamentProgressResponseSchema>;
