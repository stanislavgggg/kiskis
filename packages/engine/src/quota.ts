import { randomUUID } from 'node:crypto';
import type { Clock, ProviderQuotaConfig } from '@kiskis/shared';
import type { Db } from './tx';

/**
 * Приоритет запроса (API_CONTRACT §8 «Квота провайдера»): `live` — синк известных матчей, влияет на расчёт
 * раундов, может расходовать резерв; `normal` — каталог, импорт, sync соревнования, resync (бюджет − резерв).
 */
export type QuotaPriority = 'live' | 'normal';

/** Дневная квота исчерпана: запрос к провайдеру не выполнен. */
export class QuotaExhaustedError extends Error {
  constructor(readonly provider: string) {
    super(`Provider quota exhausted: ${provider}`);
    this.name = 'QuotaExhaustedError';
  }
}

/** Счётчик квоты, через который проходит каждый запрос к провайдеру. */
export interface QuotaGate {
  /** Атомарно резервирует один запрос; бросает `QuotaExhaustedError`, если лимит достигнут. */
  acquire(provider: string, priority: QuotaPriority): Promise<void>;
  /** Сохраняет `x-ratelimit-requests-remaining` из ответа провайдера. */
  reportRemaining(provider: string, remaining: number): Promise<void>;
}

/** UTC-сутки `Clock.now()` в виде `YYYY-MM-DD`. */
export const usageDayKey = (now: Date): string => now.toISOString().slice(0, 10);
const dayDate = (now: Date): Date => new Date(`${usageDayKey(now)}T00:00:00.000Z`);

export function quotaLimit(cfg: ProviderQuotaConfig, priority: QuotaPriority): number {
  return priority === 'live' ? cfg.budget : cfg.budget - cfg.reserve;
}

/** Реализация на таблице `ProviderUsage` (одна строка на `(provider, day)`), инкремент — одним SQL-запросом. */
export class DbQuotaGate implements QuotaGate {
  constructor(
    private readonly db: Db,
    private readonly clock: Clock,
    private readonly cfg: ProviderQuotaConfig,
  ) {}

  async acquire(provider: string, priority: QuotaPriority): Promise<void> {
    const now = this.clock.now();
    const day = dayDate(now);
    const limit = quotaLimit(this.cfg, priority);
    // INSERT создаёт строку с requests = 1 (limit ≥ 1: резерв строго меньше бюджета);
    // при конфликте — инкремент, только пока requests < limit и провайдер не сообщил remaining = 0.
    const rows = await this.db.$queryRaw<{ id: string }[]>`
      INSERT INTO "ProviderUsage" ("id", "provider", "day", "requests", "updatedAt")
      VALUES (${randomUUID()}, ${provider}, ${day}, 1, ${now})
      ON CONFLICT ("provider", "day") DO UPDATE
        SET "requests" = "ProviderUsage"."requests" + 1, "updatedAt" = ${now}
        WHERE "ProviderUsage"."requests" < ${limit}
          AND COALESCE("ProviderUsage"."remainingReported", 1) > 0
      RETURNING "id"`;
    if (rows.length === 0) throw new QuotaExhaustedError(provider);
  }

  async reportRemaining(provider: string, remaining: number): Promise<void> {
    const now = this.clock.now();
    const day = dayDate(now);
    await this.db.providerUsage.upsert({
      where: { provider_day: { provider, day } },
      create: { provider, day, requests: 0, remainingReported: remaining },
      update: { remainingReported: remaining },
    });
  }
}

/** Шлюз без счётчика (тесты провайдеров, окружения без БД). */
export const unlimitedQuota: QuotaGate = {
  acquire: async () => {},
  reportRemaining: async () => {},
};

export interface UsageItem {
  provider: string;
  day: string;
  requests: number;
  budget: number;
  reserve: number;
  remainingReported: number | null;
  exhausted: boolean;
  reserveOnly: boolean;
}

export function usageFlags(
  requests: number,
  remainingReported: number | null,
  cfg: ProviderQuotaConfig,
): { exhausted: boolean; reserveOnly: boolean } {
  return {
    exhausted: requests >= cfg.budget || remainingReported === 0,
    reserveOnly: requests >= cfg.budget - cfg.reserve,
  };
}

/** Расход квоты по именам провайдеров за последние `days` UTC-суток, новые сверху (API_CONTRACT «provider/usage»). */
export async function getProviderUsage(
  db: Db,
  clock: Clock,
  providers: readonly string[],
  days: number,
  cfg: ProviderQuotaConfig,
): Promise<UsageItem[]> {
  const today = dayDate(clock.now());
  const dayList = Array.from(
    { length: days },
    (_, i) => new Date(today.getTime() - i * 86_400_000),
  );
  const rows = await db.providerUsage.findMany({
    where: { provider: { in: [...providers] }, day: { in: dayList } },
  });
  const items: UsageItem[] = [];
  for (const d of dayList) {
    for (const provider of providers) {
      const row = rows.find((r) => r.provider === provider && r.day.getTime() === d.getTime());
      const requests = row?.requests ?? 0;
      const remainingReported = row?.remainingReported ?? null;
      items.push({
        provider,
        day: usageDayKey(d),
        requests,
        budget: cfg.budget,
        reserve: cfg.reserve,
        remainingReported,
        ...usageFlags(requests, remainingReported, cfg),
      });
    }
  }
  return items;
}

/** Симулятор: задать счётчик на сегодня (PUT /api/staging/simulator/provider/usage). */
export async function setProviderUsage(
  db: Db,
  clock: Clock,
  provider: string,
  requests: number,
  remainingReported: number | null | undefined,
): Promise<void> {
  const day = dayDate(clock.now());
  await db.providerUsage.upsert({
    where: { provider_day: { provider, day } },
    create: { provider, day, requests, remainingReported: remainingReported ?? null },
    update: { requests, ...(remainingReported !== undefined ? { remainingReported } : {}) },
  });
}
