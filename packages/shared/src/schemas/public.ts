import { z } from 'zod';
import { entryStatusSchema, isoDate, moneyString, pickSchema, sportSchema } from './common';

// Публичные данные главной v2 (API_CONTRACT §4.1, GGG-148). Без сессии и без PII:
// нет email/walletAddress/lastIp/deviceHash/name/image, нет User.id и Entry.id.

/** TTL серверного кеша тел ответов §4.1, секунды. HTTP — `Cache-Control: no-store`. */
export const PUBLIC_CACHE_TTL_SECONDS = {
  matchesUpcoming: 15,
  matchesResults: 60,
  nextDeadline: 15,
  stats: 60,
  leaderboardTop: 30,
  /** GGG-162: блок «Live tournaments». */
  tournamentsRunning: 15,
} as const;

export const PUBLIC_UPCOMING_DEFAULT_LIMIT = 12;
export const PUBLIC_UPCOMING_MAX_LIMIT = 30;
export const PUBLIC_RESULTS_DEFAULT_LIMIT = 6;
export const PUBLIC_RESULTS_MAX_LIMIT = 24;
export const PUBLIC_LEADERBOARD_TOP_SIZE = 3;
export const PUBLIC_RUNNING_TOURNAMENTS_DEFAULT_LIMIT = 6;
export const PUBLIC_RUNNING_TOURNAMENTS_MAX_LIMIT = 12;

// ---------- Query ----------
export const publicUpcomingQuerySchema = z
  .object({
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(PUBLIC_UPCOMING_MAX_LIMIT)
      .default(PUBLIC_UPCOMING_DEFAULT_LIMIT),
  })
  .strict();
export type PublicUpcomingQuery = z.infer<typeof publicUpcomingQuerySchema>;

export const publicResultsQuerySchema = z
  .object({
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(PUBLIC_RESULTS_MAX_LIMIT)
      .default(PUBLIC_RESULTS_DEFAULT_LIMIT),
  })
  .strict();
export type PublicResultsQuery = z.infer<typeof publicResultsQuerySchema>;

export const publicRunningTournamentsQuerySchema = z
  .object({
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(PUBLIC_RUNNING_TOURNAMENTS_MAX_LIMIT)
      .default(PUBLIC_RUNNING_TOURNAMENTS_DEFAULT_LIMIT),
  })
  .strict();
export type PublicRunningTournamentsQuery = z.infer<typeof publicRunningTournamentsQuerySchema>;

/** Эндпоинты без query: любой параметр — 400 VALIDATION_ERROR. */
export const publicEmptyQuerySchema = z.object({}).strict();

// ---------- Элемент матча ----------
export const publicCompetitionTypeSchema = z.enum(['LEAGUE', 'CUP']);

export const publicCompetitionBriefSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    type: publicCompetitionTypeSchema,
    country: z.string().nullable(),
    logoUrl: z.string().nullable(),
  })
  .strict();

/** CANCELLED в разделе не отдаётся. */
export const publicHomeMatchStatusSchema = z.enum(['SCHEDULED', 'LIVE', 'FINISHED']);

export const publicHomeMatchSchema = z
  .object({
    id: z.string(),
    sport: sportSchema,
    status: publicHomeMatchStatusSchema,
    startsAt: isoDate,
    /** Competition.name, если матч привязан к соревнованию, иначе Match.league. */
    league: z.string(),
    competition: publicCompetitionBriefSchema.nullable(),
    stage: z.string().nullable(),
    venue: z.string().nullable(),
    home: z.string(),
    away: z.string(),
    homeLogoUrl: z.string().nullable(),
    awayLogoUrl: z.string().nullable(),
    /** SCHEDULED — всегда null; LIVE — текущий, если известен; FINISHED — итоговый. */
    homeScore: z.number().int().nullable(),
    awayScore: z.number().int().nullable(),
    /** Только у FINISHED. */
    winner: pickSchema.nullable(),
    tournament: z.object({ id: z.string(), slug: z.string(), name: z.string() }).strict(),
    round: z.object({ id: z.string(), index: z.number().int(), lockAt: isoDate }).strict(),
  })
  // strict: лишние поля (provider*, overridden*, PII) в публичном ответе — ошибка схемы.
  .strict();
export type PublicHomeMatch = z.infer<typeof publicHomeMatchSchema>;

// ---------- GET /api/public/matches/upcoming ----------
export const publicUpcomingResponseSchema = z
  .object({ items: z.array(publicHomeMatchSchema) })
  .strict();
export type PublicUpcomingResponse = z.infer<typeof publicUpcomingResponseSchema>;

// ---------- GET /api/public/matches/results ----------
// extend сохраняет .strict() базовой схемы.
export const publicResultItemSchema = publicHomeMatchSchema.extend({
  status: z.literal('FINISHED'),
  playersCount: z.number().int().min(0),
  /** null — раунд матча ещё не SETTLED. */
  eliminatedCount: z.number().int().min(0).nullable(),
});
export const publicResultsResponseSchema = z
  .object({ items: z.array(publicResultItemSchema) })
  .strict();
export type PublicResultsResponse = z.infer<typeof publicResultsResponseSchema>;

// ---------- GET /api/public/next-deadline ----------
export const publicNextDeadlineSchema = z
  .object({
    tournament: z
      .object({
        id: z.string(),
        slug: z.string(),
        name: z.string(),
        sport: sportSchema,
        status: z.enum(['OPEN', 'RUNNING']),
        prizePool: moneyString,
        asset: z.literal('USDT'),
        aliveCount: z.number().int().min(0),
        totalCount: z.number().int().min(0),
      })
      .strict(),
    round: z
      .object({
        id: z.string(),
        index: z.number().int(),
        lockAt: isoDate,
        postponedAt: isoDate.nullable(),
      })
      .strict(),
    /** Не отменённые матчи раунда, startsAt ↑; главный матч блока — matches[0]. */
    matches: z.array(publicHomeMatchSchema).max(5),
  })
  .strict();
export const publicNextDeadlineResponseSchema = z
  .object({
    item: publicNextDeadlineSchema.nullable(),
  })
  .strict();
export type PublicNextDeadlineResponse = z.infer<typeof publicNextDeadlineResponseSchema>;

// ---------- GET /api/public/stats ----------
export const publicStatsResponseSchema = z
  .object({
    players: z.number().int().min(0),
    alivePlayers: z.number().int().min(0),
    activeTournaments: z.number().int().min(0),
    prizePool: moneyString,
    prizesPaid: moneyString,
    asset: z.literal('USDT'),
    featuredTournamentId: z.string().nullable(),
  })
  .strict();
export type PublicStatsResponse = z.infer<typeof publicStatsResponseSchema>;

// ---------- GET /api/public/leaderboard/top ----------
export const publicLeaderboardTopRowSchema = z
  .object({
    position: z.number().int().min(1),
    publicName: z.string(),
    roundsPassed: z.number().int(),
    correctPicks: z.number().int(),
    exactSkillScores: z.number().int(),
    status: entryStatusSchema,
  })
  // strict: userId/email и прочие поля игрока в публичном топе — ошибка схемы.
  .strict();
export const publicLeaderboardTopResponseSchema = z
  .object({
    tournament: z
      .object({
        id: z.string(),
        slug: z.string(),
        name: z.string(),
        status: z.enum(['OPEN', 'RUNNING', 'FINISHED']),
        aliveCount: z.number().int().min(0),
        totalCount: z.number().int().min(0),
      })
      .strict()
      .nullable(),
    /** Порядок §4 с тайбрейком Entry.createdAt ↑, Entry.id ↑; равные делят position. */
    items: z.array(publicLeaderboardTopRowSchema).max(PUBLIC_LEADERBOARD_TOP_SIZE),
  })
  .strict();
export type PublicLeaderboardTopResponse = z.infer<typeof publicLeaderboardTopResponseSchema>;

// ---------- GET /api/public/tournaments/running (GGG-162) ----------
export const publicRunningTournamentSchema = z
  .object({
    id: z.string(),
    slug: z.string(),
    name: z.string(),
    sport: sportSchema,
    status: z.literal('RUNNING'),
    /** Tournament.startAt. */
    startAt: isoDate,
    prizePool: moneyString,
    asset: z.literal('USDT'),
    aliveCount: z.number().int().min(0),
    totalCount: z.number().int().min(0),
    /** Мин. lockAt раундов PENDING с lockAt > Clock.now(); иначе null. */
    nextLockAt: isoDate.nullable(),
  })
  // strict: раунды, участники, winners, prizePerWinner в публичном списке — ошибка схемы.
  .strict();
export type PublicRunningTournament = z.infer<typeof publicRunningTournamentSchema>;

/** Порядок: nextLockAt ↑ (null — в конце), startAt ↓, id ↑. Пусто — { items: [] }. */
export const publicRunningTournamentsResponseSchema = z
  .object({
    items: z.array(publicRunningTournamentSchema).max(PUBLIC_RUNNING_TOURNAMENTS_MAX_LIMIT),
  })
  .strict();
export type PublicRunningTournamentsResponse = z.infer<
  typeof publicRunningTournamentsResponseSchema
>;
