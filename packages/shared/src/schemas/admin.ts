import { z } from 'zod';
import { MATCH_DAYS_MAX_RANGE, attentionReasonSchema, seasonSchema } from '../competitions';
import {
  cuid,
  isoDate,
  matchSourceSchema,
  matchStatusSchema,
  moneyString,
  pageSchema,
  paginationQuerySchema,
  payoutStatusSchema,
  pickSchema,
  roundStatusSchema,
  sportSchema,
  tournamentStatusSchema,
} from './common';

// ---- Dashboard ----
export const dashboardResponseSchema = z.object({
  totalUsers: z.number().int(),
  activeTournaments: z.number().int(),
  todaysFixtures: z.number().int(),
  pendingResults: z.number().int(),
});

// ---- Tournaments & Rounds ----
const prizePoolInput = z.union([z.string().regex(/^\d+(\.\d{1,2})?$/), z.number().positive()]);
export const adminTournamentCreateSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    sport: sportSchema,
    prizePool: prizePoolInput,
    startAt: isoDate,
    endAt: isoDate,
  })
  .strict()
  .refine((v) => new Date(v.endAt) > new Date(v.startAt), {
    message: 'endAt must be after startAt',
  });
export const adminTournamentPatchSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    sport: sportSchema,
    prizePool: prizePoolInput,
    startAt: isoDate,
    endAt: isoDate,
  })
  .partial()
  .strict()
  .refine((v) => Object.keys(v).length > 0, { message: 'Empty patch' });
export const adminTournamentStatusBodySchema = z
  .object({ status: z.enum(['OPEN', 'RUNNING', 'FINISHED']) })
  .strict();
export const adminTournamentSchema = z.object({
  id: z.string(),
  slug: z.string(),
  name: z.string(),
  sport: sportSchema,
  prizePool: moneyString,
  prizePerWinner: moneyString.nullable(),
  status: tournamentStatusSchema,
  startAt: isoDate,
  endAt: isoDate,
});
/**
 * Создание раунда (GGG-117, «Конструктор раунда»): без `matchIds` — прежнее поведение (`lockAt` обязателен);
 * с `matchIds` (1–5 уникальных) — создать раунд и задать состав одной операцией, `lockAt` по умолчанию —
 * самый ранний `startsAt`. `index` по умолчанию `max(index) + 1`.
 */
export const adminRoundCreateSchema = z
  .object({
    index: z.number().int().min(1).optional(),
    lockAt: isoDate.optional(),
    matchIds: z.array(cuid).min(1).max(5).optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.matchIds === undefined && v.lockAt === undefined)
      ctx.addIssue({ code: 'custom', message: 'lockAt is required', path: ['lockAt'] });
    if (v.matchIds && new Set(v.matchIds).size !== v.matchIds.length)
      ctx.addIssue({ code: 'custom', message: 'Duplicate matchId', path: ['matchIds'] });
  });
export const adminRoundPatchSchema = z.union([
  z.object({ lockAt: isoDate }).strict(),
  z.object({ postpone: z.literal(true), lockAt: isoDate }).strict(),
]);
export const adminRoundMatchesBodySchema = z
  .object({ matchIds: z.array(cuid).min(1).max(5) })
  .strict()
  .refine((v) => new Set(v.matchIds).size === v.matchIds.length, { message: 'Duplicate matchId' });
export const adminRoundSchema = z.object({
  id: z.string(),
  tournamentId: z.string(),
  index: z.number().int(),
  lockAt: isoDate,
  status: roundStatusSchema,
  needsAdminDecision: z.boolean(),
  postponedAt: isoDate.nullable(),
  /** Состав раунда (1–5 матчей), порядок по `startsAt`. */
  matchIds: z.array(z.string()),
});

// ---- Matches ----
const dateOnly = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const matchPeriodSchema = z.enum(['past', 'today', 'future']);
export const matchAssignmentSchema = z.enum(['inRound', 'free']);
/** Общие фильтры списка матчей и вида по дням (API_CONTRACT «Список матчей»). */
const matchFilterShape = {
  sport: sportSchema.optional(),
  /** id соревнования или `none` — матчи без соревнования. */
  competitionId: cuid.optional(),
  stage: z.string().max(120).optional(),
  team: z.string().max(120).optional(),
  q: z.string().max(120).optional(),
  status: matchStatusSchema.optional(),
  assignment: matchAssignmentSchema.optional(),
  attention: z.enum(['true', 'false']).optional(),
  league: z.string().max(120).optional(),
  source: matchSourceSchema.optional(),
  roundId: cuid.optional(),
  unassigned: z.enum(['true', 'false']).optional(),
};
export const adminMatchesQuerySchema = paginationQuerySchema
  .extend({
    ...matchFilterShape,
    date: dateOnly.optional(),
    period: matchPeriodSchema.optional(),
    sort: z.enum(['asc', 'desc']).optional(),
  })
  .superRefine((v, ctx) => {
    if (v.date && v.period)
      ctx.addIssue({
        code: 'custom',
        message: 'date and period are mutually exclusive',
        path: ['date'],
      });
  });
export const adminMatchesDaysQuerySchema = z
  .object({ ...matchFilterShape, from: dateOnly, to: dateOnly })
  .superRefine((v, ctx) => {
    const from = Date.parse(`${v.from}T00:00:00.000Z`);
    const to = Date.parse(`${v.to}T00:00:00.000Z`);
    if (Number.isNaN(from) || Number.isNaN(to)) {
      ctx.addIssue({ code: 'custom', message: 'Invalid date', path: ['from'] });
      return;
    }
    if (to < from)
      ctx.addIssue({ code: 'custom', message: 'to must not be before from', path: ['to'] });
    else if ((to - from) / 86_400_000 + 1 > MATCH_DAYS_MAX_RANGE)
      ctx.addIssue({
        code: 'custom',
        message: `Range must not exceed ${MATCH_DAYS_MAX_RANGE} days`,
        path: ['to'],
      });
  });
/** Путь локально хранимых логотипов (раздаёт `GET /api/uploads/logos/:name`). */
export const LOGO_PATH_PREFIX = '/api/uploads/logos/';
/** URL логотипа: http(s) либо путь загруженного через `uploads/logo` файла (javascript:/data: запрещены). */
export const logoUrlSchema = z
  .string()
  .max(500)
  .refine(
    (v) => {
      if (v.startsWith(LOGO_PATH_PREFIX)) return !v.includes('..') && !/\s/.test(v);
      try {
        const u = new URL(v);
        return u.protocol === 'https:' || u.protocol === 'http:';
      } catch {
        return false;
      }
    },
    { message: 'Invalid logo URL' },
  );
export const adminMatchSchema = z.object({
  id: z.string(),
  roundId: z.string().nullable(),
  source: matchSourceSchema,
  provider: z.string().nullable(),
  externalId: z.string().nullable(),
  sport: sportSchema,
  league: z.string(),
  home: z.string(),
  away: z.string(),
  homeLogoUrl: z.string().nullable(),
  awayLogoUrl: z.string().nullable(),
  startsAt: isoDate,
  status: matchStatusSchema,
  winner: pickSchema.nullable(),
  homeScore: z.number().int().nullable(),
  awayScore: z.number().int().nullable(),
  overriddenBy: z.string().nullable(),
  overriddenAt: isoDate.nullable(),
  // GGG-117 (совместимое расширение)
  originalStartsAt: isoDate.nullable(),
  competition: z
    .object({
      id: z.string(),
      name: z.string(),
      type: z.enum(['LEAGUE', 'CUP']),
      logoUrl: z.string().nullable(),
    })
    .nullable(),
  season: z.string().nullable(),
  stage: z.string().nullable(),
  venue: z.string().nullable(),
  round: z
    .object({
      id: z.string(),
      index: z.number().int(),
      status: roundStatusSchema,
      needsAdminDecision: z.boolean(),
      tournamentId: z.string(),
      tournamentName: z.string(),
      tournamentStatus: tournamentStatusSchema,
    })
    .nullable(),
  predictionsCount: z.number().int(),
  attentionReasons: z.array(attentionReasonSchema),
});
export const adminMatchesResponseSchema = pageSchema(adminMatchSchema);
export const adminMatchImportResponseSchema = z.object({
  created: z.number().int(),
  updated: z.number().int(),
  skippedOverridden: z.number().int(),
  skippedLocked: z.number().int(),
  matchIds: z.array(z.string()),
});

const metaString = z.string().trim().min(1).max(120);
const matchBaseShape = {
  sport: sportSchema,
  league: z.string().trim().min(1).max(120),
  home: z.string().trim().min(1).max(120),
  away: z.string().trim().min(1).max(120),
  startsAt: isoDate,
  homeLogoUrl: logoUrlSchema.optional(),
  awayLogoUrl: logoUrlSchema.optional(),
};
/** GGG-117: с `competitionId` поле `league` необязательно (по умолчанию имя соревнования); без него — обязательно. */
export const adminMatchCreateSchema = z
  .object({
    ...matchBaseShape,
    league: matchBaseShape.league.optional(),
    competitionId: cuid.optional(),
    season: metaString.optional(),
    stage: metaString.optional(),
    venue: metaString.optional(),
  })
  .strict()
  .refine((v) => v.league !== undefined || v.competitionId !== undefined, {
    message: 'league is required without competitionId',
    path: ['league'],
  });
export const adminMatchPatchSchema = z
  .object({
    ...matchBaseShape,
    homeLogoUrl: logoUrlSchema.nullable().optional(),
    awayLogoUrl: logoUrlSchema.nullable().optional(),
    competitionId: cuid.nullable(),
    season: metaString.nullable(),
    stage: metaString.nullable(),
    venue: metaString.nullable(),
  })
  .partial()
  .strict()
  .refine((v) => Object.keys(v).length > 0, { message: 'Empty patch' });
export const adminMatchImportSchema = z
  .object({
    sport: sportSchema,
    league: z.string().max(120).optional(),
    from: isoDate,
    to: isoDate,
  })
  .strict();
export const adminMatchOverrideSchema = z
  .object({
    status: z.enum(['SCHEDULED', 'LIVE', 'FINISHED']).optional(),
    winner: pickSchema.optional(),
    homeScore: z.number().int().min(0).optional(),
    awayScore: z.number().int().min(0).optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.status === 'FINISHED' && v.winner === undefined)
      ctx.addIssue({ code: 'custom', message: 'FINISHED requires winner', path: ['winner'] });
    if (v.winner !== undefined && v.status !== 'FINISHED')
      ctx.addIssue({
        code: 'custom',
        message: 'winner requires status FINISHED',
        path: ['winner'],
      });
    if (v.homeScore !== undefined && v.awayScore !== undefined && v.winner !== undefined) {
      const w = v.homeScore > v.awayScore ? 'HOME' : v.homeScore < v.awayScore ? 'AWAY' : 'DRAW';
      if (w !== v.winner)
        ctx.addIssue({ code: 'custom', message: 'score does not match winner', path: ['winner'] });
    }
  });
export const logoUploadResponseSchema = z.object({ url: z.string() });
/** Ограничения загрузки логотипа (SVG запрещён — XSS). */
export const LOGO_UPLOAD = {
  mimeTypes: ['image/png', 'image/jpeg', 'image/webp'],
  maxBytes: 1024 * 1024,
} as const;

// ---- Users ----
export const adminUserSchema = z.object({
  id: z.string(),
  email: z.string().nullable(),
  displayName: z.string().nullable(),
  walletAddress: z.string().nullable(),
  lastIp: z.string().nullable(),
  deviceHash: z.string().nullable(),
  isBanned: z.boolean(),
  multiAccountFlag: z.boolean(),
});
export const adminUsersQuerySchema = paginationQuerySchema;
export const adminUsersResponseSchema = pageSchema(adminUserSchema);

// ---- Payouts ----
export const adminPayoutSchema = z.object({
  id: z.string(),
  email: z.string().nullable(),
  displayName: z.string().nullable(),
  walletAddress: z.string(),
  amount: moneyString,
  asset: z.literal('USDT'),
  status: payoutStatusSchema,
  paidAt: isoDate.nullable(),
  isBanned: z.boolean(),
});
export const adminPayoutsQuerySchema = paginationQuerySchema.extend({
  status: payoutStatusSchema.optional(),
});
export const adminPayoutsResponseSchema = pageSchema(adminPayoutSchema);

// ---- Tracking links ----
export const TRACKING_CODE_REGEX = /^[A-Za-z0-9_-]{3,32}$/;
export const trackingCodeSchema = z.string().regex(TRACKING_CODE_REGEX);
export const adminTrackingLinkCreateSchema = z
  .object({ campaign: z.string().trim().min(1).max(120), code: trackingCodeSchema.optional() })
  .strict();
export const adminTrackingLinkPatchSchema = z
  .object({ campaign: z.string().trim().min(1).max(120) })
  .strict();
export const adminTrackingLinkSchema = z.object({
  id: z.string(),
  campaign: z.string(),
  code: z.string(),
  url: z.string(),
  clicks: z.number().int(),
  registrations: z.number().int(),
  qualifiedCount: z.number().int(),
});

// ---- Audit ----
export const adminAuditQuerySchema = paginationQuerySchema.extend({
  entityType: z.string().max(40).optional(),
  entityId: z.string().max(64).optional(),
  actorId: z.string().max(64).optional(),
  action: z.string().max(40).optional(),
});
export const adminAuditItemSchema = z.object({
  id: z.string(),
  actor: z.object({ id: z.string(), email: z.string().nullable() }),
  action: z.string(),
  entityType: z.string(),
  entityId: z.string(),
  meta: z.unknown().nullable(),
  createdAt: isoDate,
});
