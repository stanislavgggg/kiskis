import { z } from 'zod';
import {
  BULK_MAX_MATCHES,
  competitionSyncErrorSchema,
  competitionTypeSchema,
  seasonSchema,
  matchSyncChangesSchema,
} from '../competitions';
import { adminMatchSchema, adminRoundSchema } from './admin';
import {
  cuid,
  isoDate,
  matchStatusSchema,
  pageSchema,
  paginationQuerySchema,
  pickSchema,
  roundStatusSchema,
  sportSchema,
  tournamentStatusSchema,
} from './common';

// ---- Соревнования ----
export const adminCompetitionSchema = z.object({
  id: z.string(),
  provider: z.string(),
  externalId: z.string(),
  sport: sportSchema,
  type: competitionTypeSchema,
  name: z.string(),
  country: z.string().nullable(),
  logoUrl: z.string().nullable(),
  currentSeason: z.string().nullable(),
  isTracked: z.boolean(),
  lastSyncedAt: isoDate.nullable(),
  lastSyncError: competitionSyncErrorSchema.nullable(),
  counts: z.object({ past: z.number().int(), upcoming: z.number().int() }),
});
export type AdminCompetition = z.infer<typeof adminCompetitionSchema>;

export const adminCompetitionsQuerySchema = paginationQuerySchema.extend({
  sport: sportSchema.optional(),
  type: competitionTypeSchema.optional(),
  tracked: z.enum(['true', 'false']).optional(),
  q: z.string().max(120).optional(),
});
export const adminCompetitionsResponseSchema = pageSchema(adminCompetitionSchema);

export const adminCompetitionCatalogQuerySchema = z.object({
  sport: sportSchema,
  country: z.string().trim().min(1).max(60).optional(),
  name: z.string().trim().min(3).max(60).optional(),
  type: competitionTypeSchema.optional(),
});
export const CATALOG_MAX_ITEMS = 200;
export const adminCompetitionCatalogItemSchema = z.object({
  provider: z.string(),
  externalId: z.string(),
  sport: sportSchema,
  type: competitionTypeSchema,
  name: z.string(),
  country: z.string().nullable(),
  logoUrl: z.string().nullable(),
  currentSeason: z.string().nullable(),
  competitionId: z.string().nullable(),
  isTracked: z.boolean(),
});
export const adminCompetitionCatalogResponseSchema = z.object({
  items: z.array(adminCompetitionCatalogItemSchema),
  truncated: z.boolean(),
});

export const adminCompetitionTrackSchema = z
  .object({ sport: sportSchema, externalId: z.string().trim().min(1).max(64) })
  .strict();
export const adminCompetitionPatchSchema = z.object({ currentSeason: seasonSchema }).strict();
export const adminCompetitionSyncResponseSchema = z.object({
  created: z.number().int(),
  updated: z.number().int(),
  skippedOverridden: z.number().int(),
  skippedLocked: z.number().int(),
  matchIds: z.array(z.string()),
  competition: adminCompetitionSchema,
});

export const adminProviderUsageQuerySchema = z.object({
  days: z.coerce.number().int().min(1).max(7).default(1),
});
export const adminProviderUsageItemSchema = z.object({
  provider: z.string(),
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  requests: z.number().int(),
  budget: z.number().int(),
  reserve: z.number().int(),
  remainingReported: z.number().int().nullable(),
  exhausted: z.boolean(),
  reserveOnly: z.boolean(),
});
export const adminProviderUsageResponseSchema = z.object({
  items: z.array(adminProviderUsageItemSchema),
});

// ---- Матчи: вид по дням, очередь, карточка, действия ----
export const adminMatchDaySchema = z.object({
  date: z.string(),
  total: z.number().int(),
  byStatus: z.object({
    SCHEDULED: z.number().int(),
    LIVE: z.number().int(),
    FINISHED: z.number().int(),
    CANCELLED: z.number().int(),
  }),
  inRound: z.number().int(),
  attention: z.number().int(),
});
export const adminMatchDaysResponseSchema = z.object({ items: z.array(adminMatchDaySchema) });

export const adminAttentionSummarySchema = z.object({
  total: z.number().int(),
  byReason: z.object({
    RESULT_OVERDUE: z.number().int(),
    PROVIDER_POSTPONED: z.number().int(),
    PROVIDER_MISMATCH: z.number().int(),
    CANCELLED_IN_ACTIVE_ROUND: z.number().int(),
    ROUND_NEEDS_DECISION: z.number().int(),
  }),
});

export const adminMatchCardSchema = z.object({
  match: adminMatchSchema,
  providerSnapshot: z
    .object({
      status: z.string(),
      startsAt: isoDate.nullable(),
      winner: pickSchema.nullable(),
      homeScore: z.number().int().nullable(),
      awayScore: z.number().int().nullable(),
      syncedAt: isoDate.nullable(),
    })
    .nullable(),
  usage: z.object({
    round: z
      .object({
        id: z.string(),
        index: z.number().int(),
        status: roundStatusSchema,
        lockAt: isoDate,
        needsAdminDecision: z.boolean(),
      })
      .nullable(),
    tournament: z
      .object({
        id: z.string(),
        name: z.string(),
        status: tournamentStatusSchema,
        sport: sportSchema,
      })
      .nullable(),
  }),
  predictions: z.object({
    total: z.number().int(),
    HOME: z.number().int(),
    DRAW: z.number().int(),
    AWAY: z.number().int(),
    withSkillScore: z.number().int(),
    excluded: z.number().int(),
  }),
  history: z.array(
    z.discriminatedUnion('source', [
      z.object({
        source: z.literal('ADMIN'),
        at: isoDate,
        action: z.string(),
        actor: z.object({ id: z.string(), email: z.string().nullable() }),
        meta: z.unknown().nullable(),
      }),
      z.object({
        source: z.literal('SYNC'),
        at: isoDate,
        kind: z.enum(['CREATED', 'UPDATED']),
        trigger: z.string(),
        changes: matchSyncChangesSchema,
      }),
    ]),
  ),
});
export const MATCH_HISTORY_LIMIT = 100;

export const adminMatchRescheduleSchema = z.object({ startsAt: isoDate }).strict();
export const adminMatchResyncSchema = z
  .object({ releaseOverride: z.boolean().optional() })
  .strict();
export const RESYNC_OUTCOMES = [
  'updated',
  'unchanged',
  'skippedOverridden',
  'skippedLocked',
  'missing',
] as const;
export const adminMatchResyncResponseSchema = z.object({
  outcome: z.enum(RESYNC_OUTCOMES),
  releasedOverride: z.boolean(),
  match: adminMatchSchema,
});

export const adminMatchBulkSchema = z
  .object({
    action: z.enum(['cancel', 'reschedule', 'resync']),
    matchIds: z.array(cuid).min(1).max(BULK_MAX_MATCHES),
    startsAt: isoDate.optional(),
    shiftMinutes: z.number().int().min(-86_400).max(86_400).optional(),
    releaseOverride: z.boolean().optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (new Set(v.matchIds).size !== v.matchIds.length)
      ctx.addIssue({ code: 'custom', message: 'Duplicate matchId', path: ['matchIds'] });
    const hasTime = v.startsAt !== undefined;
    const hasShift = v.shiftMinutes !== undefined;
    if (v.action === 'reschedule') {
      if (hasTime === hasShift)
        ctx.addIssue({
          code: 'custom',
          message: 'reschedule requires exactly one of startsAt or shiftMinutes',
          path: ['startsAt'],
        });
      if (v.shiftMinutes === 0)
        ctx.addIssue({
          code: 'custom',
          message: 'shiftMinutes must not be 0',
          path: ['shiftMinutes'],
        });
    } else if (hasTime || hasShift) {
      ctx.addIssue({
        code: 'custom',
        message: 'startsAt/shiftMinutes are only for reschedule',
        path: [hasTime ? 'startsAt' : 'shiftMinutes'],
      });
    }
    if (v.releaseOverride !== undefined && v.action !== 'resync')
      ctx.addIssue({
        code: 'custom',
        message: 'releaseOverride is only for resync',
        path: ['releaseOverride'],
      });
  });
export const adminMatchBulkResultSchema = z.union([
  z.object({
    matchId: z.string(),
    ok: z.literal(true),
    outcome: z.enum(['changed', 'unchanged', ...RESYNC_OUTCOMES]),
  }),
  z.object({
    matchId: z.string(),
    ok: z.literal(false),
    error: z.object({ code: z.string(), message: z.string() }),
  }),
]);
export const adminMatchBulkResponseSchema = z.object({
  bulkId: z.string(),
  results: z.array(adminMatchBulkResultSchema),
});

export const adminRoundAddMatchesSchema = z
  .object({ matchIds: z.array(cuid).min(1).max(5) })
  .strict()
  .refine((v) => new Set(v.matchIds).size === v.matchIds.length, { message: 'Duplicate matchId' });

// Реэкспорт для удобства потребителей.
export type AdminRound = z.infer<typeof adminRoundSchema>;
export { matchStatusSchema };
