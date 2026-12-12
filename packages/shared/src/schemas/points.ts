import { z } from 'zod';
import {
  cuid,
  isoDate,
  moneyString,
  pageSchema,
  paginationQuerySchema,
  payoutStatusSchema,
} from './common';
import {
  ADMIN_ADJUST_MAX_ABS,
  pointReasonSchema,
  pointSourceTypeSchema,
  seasonIdSchema,
  seasonStatusSchema,
} from '../points';
import { payoutHoldReasonSchema, signalKindSchema } from '../antifraud';

/**
 * GGG-165 (Phase 2, GGG-51): схемы API очков, сезонов и антифрода (API_CONTRACT §2.2, §6 «Очки, сезоны и антифрод»).
 */

// ---- Сезоны (публично) ----
export const seasonSummarySchema = z.object({
  id: seasonIdSchema,
  startsAt: isoDate,
  /** Начало следующего месяца (не входит в сезон). */
  endsAt: isoDate,
  status: seasonStatusSchema,
});
export type SeasonSummary = z.infer<typeof seasonSummarySchema>;

export const seasonsResponseSchema = z.object({
  current: seasonSummarySchema,
  /** От текущего к самому раннему сезону с записями журнала, новые сверху. */
  items: z.array(seasonSummarySchema),
});

export const seasonParamsSchema = z.object({ seasonId: seasonIdSchema });
export const seasonLeaderboardQuerySchema = paginationQuerySchema;
export const seasonLeaderboardRowSchema = z.object({
  rank: z.number().int().min(1),
  publicName: z.string(),
  points: z.number().int().min(1),
  /** true — строка текущего пользователя (без сессии всегда false). */
  isMe: z.boolean(),
  /** Призовое место по SEASON_PRIZES (сумма) — у ENDED/FINALIZED и как «в зоне призов» у ACTIVE; иначе null. */
  prize: z.object({ amount: moneyString, asset: z.literal('USDT') }).nullable(),
});
export const seasonLeaderboardResponseSchema = pageSchema(seasonLeaderboardRowSchema).extend({
  season: seasonSummarySchema,
  /** Моё место (сессия есть): rank = null — меня нет в рейтинге (0 очков, ≤ 0 или бан). Без сессии — null. */
  me: z.object({ rank: z.number().int().min(1).nullable(), points: z.number().int() }).nullable(),
});

// ---- Мой журнал очков ----
const ledgerContextSchema = z
  .object({
    tournamentId: z.string(),
    tournamentName: z.string(),
    /** Round.index для причин раунда; null — TOURNAMENT_WIN. */
    roundIndex: z.number().int().nullable(),
  })
  .nullable();

export const pointLedgerItemSchema = z.object({
  id: z.string(),
  amount: z.number().int(),
  reason: pointReasonSchema,
  sourceType: pointSourceTypeSchema,
  /** true — корректирующая запись слота (n ≥ 2: пересчёт раунда). */
  isCorrection: z.boolean(),
  seasonId: seasonIdSchema,
  context: ledgerContextSchema,
  createdAt: isoDate,
});
export const mePointsQuerySchema = paginationQuerySchema;
export const mePointsResponseSchema = pageSchema(pointLedgerItemSchema).extend({
  balance: z.number().int(),
  season: z.object({
    id: seasonIdSchema,
    points: z.number().int(),
    rank: z.number().int().min(1).nullable(),
  }),
});

// ---- Админ: журнал и корректировка ----
export const adminPointLedgerItemSchema = pointLedgerItemSchema.extend({
  sourceId: z.string(),
  subjectId: z.string().nullable(),
  idempotencyKey: z.string(),
  actor: z.object({ id: z.string(), email: z.string().nullable() }).nullable(),
  note: z.string().nullable(),
});
export const adminUserPointsQuerySchema = paginationQuerySchema.extend({
  seasonId: seasonIdSchema.optional(),
  reason: pointReasonSchema.optional(),
});
export const adminUserPointsResponseSchema = pageSchema(adminPointLedgerItemSchema).extend({
  userId: z.string(),
  balance: z.number().int(),
  currentSeason: z.object({ id: seasonIdSchema, points: z.number().int() }),
});

export const adminNoteSchema = z.string().trim().min(3).max(500);
export const adminPointsAdjustBodySchema = z
  .object({
    amount: z
      .number()
      .int()
      .min(-ADMIN_ADJUST_MAX_ABS)
      .max(ADMIN_ADJUST_MAX_ABS)
      .refine((v) => v !== 0, { message: 'amount must not be 0' }),
    note: adminNoteSchema,
    /** uuid, генерирует клиент на каждую форму; повтор с тем же requestId не создаёт вторую запись. */
    requestId: z.string().uuid(),
  })
  .strict();
export const adminPointsAdjustResponseSchema = z.object({
  entry: adminPointLedgerItemSchema,
  balance: z.number().int(),
});

// ---- Админ: сезоны ----
export const adminSeasonStandingSchema = z.object({
  rank: z.number().int().min(1),
  userId: z.string(),
  email: z.string().nullable(),
  publicName: z.string(),
  points: z.number().int(),
  walletSet: z.boolean(),
  /** id кластера антифрода (§12.5) или null. */
  clusterId: z.string().nullable(),
  prize: z
    .object({ place: z.number().int(), amount: moneyString, asset: z.literal('USDT') })
    .nullable(),
});
export const adminSeasonsResponseSchema = z.object({
  items: z.array(
    seasonSummarySchema.extend({
      participants: z.number().int().min(0),
      finalizedAt: isoDate.nullable(),
    }),
  ),
});
export const adminSeasonResponseSchema = pageSchema(adminSeasonStandingSchema).extend({
  season: seasonSummarySchema,
  finalizedAt: isoDate.nullable(),
  /** Только у FINALIZED: зафиксированные призы (из SeasonPrize) и их выплаты. */
  prizes: z.array(
    z.object({
      place: z.number().int(),
      userId: z.string(),
      publicName: z.string(),
      points: z.number().int(),
      amount: moneyString,
      asset: z.literal('USDT'),
      payout: z
        .object({ id: z.string(), status: payoutStatusSchema, onHold: z.boolean() })
        .nullable(),
    }),
  ),
});
export const adminSeasonFinalizeBodySchema = z.object({}).strict();

// ---- Админ: антифрод ----
export const adminClusterMemberSchema = z.object({
  userId: z.string(),
  email: z.string().nullable(),
  publicName: z.string(),
  isBanned: z.boolean(),
  walletAddress: z.string().nullable(),
  createdAt: isoDate,
  balance: z.number().int(),
  payouts: z.object({
    pending: z.number().int().min(0),
    onHold: z.number().int().min(0),
    paid: z.number().int().min(0),
  }),
});
export const adminClusterSchema = z.object({
  id: z.string(),
  size: z.number().int().min(2),
  members: z.array(adminClusterMemberSchema),
  links: z.array(
    z.object({ kind: signalKindSchema, value: z.string(), userIds: z.array(z.string()).min(2) }),
  ),
  payoutsOnHold: z.number().int().min(0),
});
export const adminClustersQuerySchema = paginationQuerySchema.extend({
  /** Только кластеры с выплатами на удержании. */
  onHold: z.enum(['true', 'false']).optional(),
});
export const adminClustersResponseSchema = pageSchema(adminClusterSchema);
export const adminUserClusterResponseSchema = z.object({ cluster: adminClusterSchema.nullable() });

// ---- Админ: удержание выплаты ----
export const adminPayoutHoldBodySchema = z.object({ note: adminNoteSchema }).strict();
export const payoutHoldSchema = z.object({
  /** На удержании: heldAt != null && releasedAt == null. */
  active: z.boolean(),
  reason: payoutHoldReasonSchema.nullable(),
  heldAt: isoDate.nullable(),
  releasedAt: isoDate.nullable(),
  releasedBy: z.object({ id: z.string(), email: z.string().nullable() }).nullable(),
  note: z.string().nullable(),
});
export const payoutKindSchema = z.enum(['TOURNAMENT', 'SEASON']);

/** Ответ hold / release-hold и поля, добавляемые к элементу Payouts Queue (adminPayoutSchema). */
export const adminPayoutHoldResponseSchema = z.object({
  id: cuid,
  status: payoutStatusSchema,
  hold: payoutHoldSchema,
});
