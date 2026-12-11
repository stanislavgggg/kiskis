import { z } from 'zod';
import { SKILL_SCORE_REGEX } from '../skillScore';

export const sportSchema = z.enum(['FOOTBALL', 'BASKETBALL']);
export type Sport = z.infer<typeof sportSchema>;
export const pickSchema = z.enum(['HOME', 'DRAW', 'AWAY']);
export type Pick = z.infer<typeof pickSchema>;
export const matchStatusSchema = z.enum(['SCHEDULED', 'LIVE', 'FINISHED', 'CANCELLED']);
export const matchSourceSchema = z.enum(['API', 'MANUAL']);
export const entryStatusSchema = z.enum(['ALIVE', 'ELIMINATED', 'WINNER']);
export const eliminationReasonSchema = z.enum(['ROUND', 'BAN']);
export const payoutStatusSchema = z.enum(['PENDING', 'PAID']);
export const tournamentStatusSchema = z.enum(['DRAFT', 'OPEN', 'RUNNING', 'FINISHED']);
export const roundStatusSchema = z.enum(['PENDING', 'LOCKED', 'SETTLED']);
export const userRoleSchema = z.enum(['PLAYER', 'ADMIN']);

/** ISO 8601 UTC в ответах. */
export const isoDate = z.string().datetime();
/** Денежные суммы — десятичная строка с 2 знаками, например "50.00". */
export const moneyString = z.string().regex(/^\d+\.\d{2}$/);

/** Ник: SPEC §9 п.10 / API_CONTRACT §1. */
export const DISPLAY_NAME_REGEX = /^[A-Za-z0-9_]{3,24}$/;
export const displayNameSchema = z.string().regex(DISPLAY_NAME_REGEX);

/**
 * Адрес кошелька для выплаты USDT. Контракт не фиксирует сеть; принимаем EVM (0x + 40 hex)
 * и TRON (T + 33 base58). Расширение списка сетей — через Architect.
 */
export const WALLET_REGEX = /^(0x[a-fA-F0-9]{40}|T[1-9A-HJ-NP-Za-km-z]{33})$/;
export const walletAddressSchema = z.string().regex(WALLET_REGEX);

/** `H-A`, два целых 0–999 (API_CONTRACT §3 п.4). Проверка «равный счёт» для баскетбола — в сервисе (нужен sport). */
export const skillScoreSchema = z.string().regex(SKILL_SCORE_REGEX);

export const cuid = z.string().min(1).max(64);

export const LIST_DEFAULT_LIMIT = 50;
export const LIST_MAX_LIMIT = 200;
export const paginationQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(LIST_MAX_LIMIT).default(LIST_DEFAULT_LIMIT),
  cursor: z.string().min(1).max(128).optional(),
});
export type PaginationQuery = z.infer<typeof paginationQuerySchema>;

export function pageSchema<T extends z.ZodTypeAny>(item: T) {
  return z.object({ items: z.array(item), nextCursor: z.string().nullable() });
}
