import { z } from 'zod';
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
  })
  .strict();
export const simulatorProviderSyncResponseSchema = z.object({
  created: z.number().int(),
  updated: z.number().int(),
  skippedOverridden: z.number().int(),
  skippedLocked: z.number().int(),
});
export const simulatorSeedBodySchema = z.object({ now: isoDate.optional() }).strict();
export const simulatorSeedResponseSchema = z.object({
  now: isoDate,
  ids: z.record(z.string(), z.record(z.string(), z.string())),
});
export const simulatorLoginAsBodySchema = z.object({ userId: z.string().min(1) }).strict();
