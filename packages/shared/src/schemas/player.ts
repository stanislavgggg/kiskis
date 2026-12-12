import { z } from 'zod';
import {
  cuid,
  displayNameSchema,
  eliminationReasonSchema,
  entryStatusSchema,
  isoDate,
  matchSourceSchema,
  matchStatusSchema,
  moneyString,
  pageSchema,
  paginationQuerySchema,
  payoutStatusSchema,
  pickSchema,
  roundStatusSchema,
  skillScoreSchema,
  sportSchema,
  tournamentStatusSchema,
  userRoleSchema,
  walletAddressSchema,
} from './common';

// ---------- /api/me ----------
export const meEntrySchema = z.object({
  tournamentId: z.string(),
  status: entryStatusSchema,
  eliminatedInRound: z.number().int().nullable(),
  eliminationReason: eliminationReasonSchema.nullable(),
});
export const mePayoutSchema = z.object({
  /** GGG-165: приз турнира (`tournamentId`) или месячного сезона (`seasonId`). Удержание игроку не показывается. */
  kind: z.enum(['TOURNAMENT', 'SEASON']),
  tournamentId: z.string().nullable(),
  seasonId: z.string().nullable(),
  amount: moneyString,
  asset: z.literal('USDT'),
  status: payoutStatusSchema,
  paidAt: isoDate.nullable(),
});
export const meResponseSchema = z.object({
  id: z.string(),
  email: z.string().nullable(),
  displayName: z.string().nullable(),
  publicName: z.string(),
  role: userRoleSchema,
  walletAddress: z.string().nullable(),
  isBanned: z.boolean(),
  qualifiedAt: isoDate.nullable(),
  trackingLink: z.object({ code: z.string() }).nullable(),
  entries: z.array(meEntrySchema),
  payouts: z.array(mePayoutSchema),
});
export type MeResponse = z.infer<typeof meResponseSchema>;

export const patchMeBodySchema = z
  .object({
    walletAddress: walletAddressSchema.optional(),
    displayName: displayNameSchema.nullable().optional(),
  })
  .strict()
  .refine((v) => v.walletAddress !== undefined || v.displayName !== undefined, {
    message: 'At least one of walletAddress, displayName is required',
  });
export type PatchMeBody = z.infer<typeof patchMeBodySchema>;

// ---------- Tournaments ----------
export const roundBriefSchema = z.object({
  id: z.string(),
  index: z.number().int(),
  lockAt: isoDate,
  status: roundStatusSchema,
});
export const tournamentListItemSchema = z.object({
  id: z.string(),
  slug: z.string(),
  name: z.string(),
  sport: sportSchema,
  prizePool: moneyString,
  asset: z.literal('USDT'),
  status: tournamentStatusSchema,
  startAt: isoDate,
  endAt: isoDate,
  aliveCount: z.number().int(),
  totalCount: z.number().int(),
  currentRound: roundBriefSchema.nullable(),
});
export const tournamentListQuerySchema = paginationQuerySchema;
export const tournamentListResponseSchema = pageSchema(tournamentListItemSchema);

export const publicMatchSchema = z.object({
  id: z.string(),
  sport: sportSchema,
  league: z.string(),
  home: z.string(),
  away: z.string(),
  homeLogoUrl: z.string().nullable(),
  awayLogoUrl: z.string().nullable(),
  startsAt: isoDate,
  status: matchStatusSchema,
  source: matchSourceSchema.optional(),
  winner: pickSchema.nullable(),
  homeScore: z.number().int().nullable(),
  awayScore: z.number().int().nullable(),
});
export const publicRoundSchema = roundBriefSchema.extend({
  postponedAt: isoDate.nullable(),
  matches: z.array(publicMatchSchema),
});
export const winnerBriefSchema = z.object({ userId: z.string(), publicName: z.string() });
export const tournamentDetailSchema = tournamentListItemSchema.extend({
  rounds: z.array(publicRoundSchema),
  winners: z.array(winnerBriefSchema),
});
export type TournamentDetail = z.infer<typeof tournamentDetailSchema>;

export const joinResponseSchema = z.object({
  entry: z.object({ id: z.string(), tournamentId: z.string(), status: entryStatusSchema }),
});

export const myPredictionSchema = z.object({
  matchId: z.string(),
  roundId: z.string().nullable(),
  pick: pickSchema,
  skillScore: z.string().nullable(),
  updatedAt: isoDate,
});
export const myEntrySchema = z.object({
  id: z.string(),
  status: entryStatusSchema,
  eliminatedInRound: z.number().int().nullable(),
  eliminationReason: eliminationReasonSchema.nullable(),
  predictions: z.array(myPredictionSchema),
});

// ---------- Predictions ----------
export const predictionItemSchema = z.object({
  matchId: cuid,
  pick: pickSchema,
  skillScore: skillScoreSchema.optional(),
});
export const putPredictionsBodySchema = z
  .object({
    predictions: z
      .array(predictionItemSchema)
      .min(1)
      .max(5)
      .refine((a) => new Set(a.map((p) => p.matchId)).size === a.length, {
        message: 'Duplicate matchId',
      }),
  })
  .strict();
export type PutPredictionsBody = z.infer<typeof putPredictionsBodySchema>;
export const putPredictionsResponseSchema = z.object({
  predictions: z.array(myPredictionSchema),
});

// ---------- Leaderboard ----------
export const leaderboardRowSchema = z.object({
  position: z.number().int(),
  userId: z.string(),
  publicName: z.string(),
  correctPicks: z.number().int(),
  roundsPassed: z.number().int(),
  exactSkillScores: z.number().int(),
  status: entryStatusSchema,
});
export const leaderboardResponseSchema = pageSchema(leaderboardRowSchema).extend({
  aliveCount: z.number().int(),
  totalCount: z.number().int(),
});
export type LeaderboardResponse = z.infer<typeof leaderboardResponseSchema>;
