import { z } from 'zod';
import { SEASON_REGEX, competitionSyncErrorSchema, competitionTypeSchema } from '../competitions';
import { isoDate, pickSchema, sportSchema } from './common';

export const simulatorClockBodySchema = z.union([
  z.object({ now: isoDate }).strict(),
  z.object({ shiftSeconds: z.number().int() }).strict(),
]);
export const simulatorResultBodySchema = z
  .object({
    status: z.enum(['FINISHED', 'CANCELLED']),
    winner: pickSchema.optional(),
    homeScore: z.number().int().min(0).optional(),
    awayScore: z.number().int().min(0).optional(),
  })
  .strict();
export const PROVIDER_STATUSES = [
  'SCHEDULED',
  'LIVE',
  'FINISHED',
  'POSTPONED',
  'SUSPENDED',
  'ABANDONED',
  'CANCELLED',
  'AWARDED',
] as const;
export const simulatorProviderFixtureSchema = z
  .object({
    sport: sportSchema,
    league: z.string().min(1).max(120),
    home: z.string().min(1).max(120),
    away: z.string().min(1).max(120),
    startsAt: isoDate.nullable(),
    status: z.enum(PROVIDER_STATUSES),
    winner: pickSchema.optional(),
    homeScore: z.number().int().min(0).optional(),
    awayScore: z.number().int().min(0).optional(),
    // GGG-117: фикстура соревнования (`competitionExternalId` + `season`), метаданные матча
    competitionExternalId: z.string().min(1).max(64).optional(),
    season: z.string().regex(SEASON_REGEX).optional(),
    stage: z.string().min(1).max(120).optional(),
    venue: z.string().min(1).max(120).optional(),
  })
  .strict();
export const simulatorProviderCompetitionSchema = z
  .object({
    sport: sportSchema,
    type: competitionTypeSchema,
    name: z.string().min(1).max(120),
    country: z.string().min(1).max(60).optional(),
    logoUrl: z.string().max(500).optional(),
    currentSeason: z.string().regex(SEASON_REGEX),
  })
  .strict();
export const simulatorProviderUsageBodySchema = z
  .object({
    provider: z.string().min(1).max(64),
    requests: z.number().int().min(0),
    remainingReported: z.number().int().min(0).nullable().optional(),
  })
  .strict();
export const simulatorProviderSyncResponseSchema = z.object({
  created: z.number().int(),
  updated: z.number().int(),
  skippedOverridden: z.number().int(),
  skippedLocked: z.number().int(),
  quotaExhausted: z.boolean(),
});
export const simulatorImportTrackedResponseSchema = z.object({
  competitions: z.array(
    z.object({
      id: z.string(),
      created: z.number().int(),
      updated: z.number().int(),
      skippedOverridden: z.number().int(),
      skippedLocked: z.number().int(),
      error: competitionSyncErrorSchema.nullable(),
    }),
  ),
});
export const simulatorSeedBodySchema = z.object({ now: isoDate.optional() }).strict();
export const simulatorSeedResponseSchema = z.object({
  now: isoDate,
  ids: z.record(z.string(), z.record(z.string(), z.string())),
});
export const simulatorLoginAsBodySchema = z.object({ userId: z.string().min(1) }).strict();
