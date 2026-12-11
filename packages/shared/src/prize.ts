import { z } from 'zod';

/** Типизированный конфиг призов (SPEC §9 п.2). Актив в БД не хранится. */
export const prizeConfigSchema = z.object({ asset: z.literal('USDT') });
export type PrizeConfig = z.infer<typeof prizeConfigSchema>;
export const PRIZE_CONFIG: PrizeConfig = prizeConfigSchema.parse({ asset: 'USDT' });
export const PRIZE_ASSET = PRIZE_CONFIG.asset;

/** floor(prizePool × 100 / N) / 100 — работает в центах, без float-дрейфа. */
export function prizePerWinner(prizePoolCents: bigint, winners: number): bigint {
  if (winners <= 0) throw new Error('winners must be > 0');
  return prizePoolCents / BigInt(winners);
}
