import { z } from 'zod';
import { cuid, isoDate, roundStatusSchema } from './schemas/common';

/** Ключи, запрещённые в `AdminAuditLog.meta` (PII; API_CONTRACT §6). */
export const FORBIDDEN_META_KEYS = ['email', 'walletAddress', 'lastIp', 'deviceHash'] as const;

export const ENTITY_TYPES = [
  'Match',
  'Round',
  'Tournament',
  'User',
  'Payout',
  'TrackingLink',
  'Season', // GGG-165: SEASON_FINALIZE (entityId = "YYYY-MM")
] as const;
export const entityTypeSchema = z.enum(ENTITY_TYPES);

/** Рекурсивно отклоняет объект, если в нём где-то есть запрещённый ключ. */
function hasForbiddenKey(v: unknown): boolean {
  if (Array.isArray(v)) return v.some(hasForbiddenKey);
  if (v && typeof v === 'object') {
    return Object.entries(v).some(
      ([k, val]) => (FORBIDDEN_META_KEYS as readonly string[]).includes(k) || hasForbiddenKey(val),
    );
  }
  return false;
}

function meta<T extends z.ZodRawShape>(shape: T) {
  return z
    .object(shape)
    .passthrough()
    .refine((v) => !hasForbiddenKey(v), { message: 'PII keys are forbidden in audit meta' });
}

const ids = z.array(cuid);
const via = z.literal('simulator').optional();
const changes = z.record(z.string(), z.object({ from: z.unknown(), to: z.unknown() }));

export const AUDIT_META_SCHEMAS = {
  MATCH_CREATE: meta({ homeLogoUrl: z.string().nullish(), awayLogoUrl: z.string().nullish() }),
  MATCH_IMPORT: meta({ matchIds: ids }),
  MATCH_UPDATE: meta({
    changes,
    homeLogoUrl: z.string().nullish(),
    awayLogoUrl: z.string().nullish(),
  }),
  MATCH_CANCEL: meta({
    via,
    resettledRoundId: cuid.optional(),
    changedEntryIds: ids.optional(),
  }),
  MATCH_OVERRIDE: meta({
    via,
    resettledRoundId: cuid.optional(),
    changedEntryIds: ids.optional(),
  }),
  ROUND_CREATE: meta({ index: z.number().int(), lockAt: isoDate }),
  ROUND_UPDATE: meta({ oldLockAt: isoDate, newLockAt: isoDate }),
  ROUND_POSTPONE: meta({
    fromStatus: roundStatusSchema,
    oldLockAt: isoDate,
    newLockAt: isoDate,
  }),
  ROUND_MATCHES_SET: meta({ before: ids, after: ids }),
  /** GGG-164: удаление раунда черновика (только DRAFT), с перенумерацией следующих. */
  ROUND_DELETE: meta({
    index: z.number().int(),
    lockAt: isoDate,
    matchIds: ids,
    reindexed: z.array(z.object({ roundId: cuid, from: z.number().int(), to: z.number().int() })),
  }),
  TOURNAMENT_CREATE: meta({}),
  TOURNAMENT_UPDATE: meta({ changes }),
  TOURNAMENT_STATUS: meta({
    from: z.string(),
    to: z.string(),
    winnerEntryIds: ids.optional(),
    /** GGG-164: публикация мастером (`POST .../publish`) — `"publish"`. */
    via: z.literal('publish').optional(),
  }),
  TOURNAMENT_DELETE: meta({}),
  USER_BAN: meta({ eliminatedEntryIds: ids, deletedPayoutIds: ids }),
  USER_UNBAN: meta({}),
  PAYOUT_MARK_PAID: meta({}),
  TRACKING_LINK_CREATE: meta({}),
  TRACKING_LINK_UPDATE: meta({ changes }),
  TRACKING_LINK_DELETE: meta({}),
  /** GGG-165 (SPEC §12.6): ручная корректировка очков; entityType = User, entityId = userId. */
  POINTS_ADJUST: meta({
    ledgerEntryId: cuid,
    amount: z.number().int(),
    note: z.string(),
    seasonId: z.string(),
    balanceAfter: z.number().int(),
  }),
  /** GGG-165 (SPEC §12.5): ручное удержание / снятие; entityType = Payout. */
  PAYOUT_HOLD: meta({ note: z.string() }),
  PAYOUT_HOLD_RELEASE: meta({ note: z.string(), reason: z.enum(['CLUSTER', 'MANUAL']) }),
  /** GGG-165 (SPEC §12.4): подведение итогов сезона; entityType = Season, entityId = "YYYY-MM". */
  SEASON_FINALIZE: meta({
    prizes: z.array(
      z.object({
        place: z.number().int(),
        userId: cuid,
        points: z.number().int(),
        amount: z.string(),
        payoutId: cuid.nullable(),
        onHold: z.boolean(),
      }),
    ),
  }),
} as const;

export type AdminActionName = keyof typeof AUDIT_META_SCHEMAS;
export const ADMIN_ACTIONS = Object.keys(AUDIT_META_SCHEMAS) as AdminActionName[];

/** Валидирует `meta` под конкретный action; бросает ZodError (в т.ч. при PII-ключах). */
export function parseAuditMeta(
  action: AdminActionName,
  metaValue: unknown,
): Record<string, unknown> {
  return AUDIT_META_SCHEMAS[action].parse(metaValue ?? {});
}
