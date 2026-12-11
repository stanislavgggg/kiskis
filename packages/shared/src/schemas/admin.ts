import { z } from 'zod';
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
export const adminRoundCreateSchema = z
  .object({ index: z.number().int().min(1), lockAt: isoDate })
  .strict();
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
});

// ---- Matches ----
export const adminMatchesQuerySchema = paginationQuerySchema.extend({
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  sport: sportSchema.optional(),
  league: z.string().max(120).optional(),
  source: matchSourceSchema.optional(),
  status: matchStatusSchema.optional(),
  roundId: cuid.optional(),
  unassigned: z.enum(['true', 'false']).optional(),
});
export const adminMatchCreateSchema = z
  .object({
    sport: sportSchema,
    league: z.string().trim().min(1).max(120),
    home: z.string().trim().min(1).max(120),
    away: z.string().trim().min(1).max(120),
    startsAt: isoDate,
    homeLogoUrl: z.string().url().max(500).optional(),
    awayLogoUrl: z.string().url().max(500).optional(),
  })
  .strict();
export const adminMatchPatchSchema = adminMatchCreateSchema
  .partial()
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
