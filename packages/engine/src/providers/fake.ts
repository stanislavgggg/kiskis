import {
  isSimulatorEnabled,
  simulatorProviderFixtureSchema,
  type AppEnv,
  type Sport,
} from '@kiskis/shared';
import type { z } from 'zod';
import type { FixtureQuery, ProviderFixture, SportsProvider } from './types';

/** Минимальный Redis (совместим с ioredis): хеш `externalId → JSON`. */
export interface FakeProviderStore {
  hget(key: string, field: string): Promise<string | null>;
  hset(key: string, field: string, value: string): Promise<unknown>;
  hgetall(key: string): Promise<Record<string, string>>;
  del(key: string): Promise<unknown>;
}

export const FAKE_PROVIDER_KEY = 'fake-provider:fixtures';
export const FAKE_PROVIDER_NAME = 'fake';

export type FakeFixtureInput = z.input<typeof simulatorProviderFixtureSchema>;

/**
 * Fake-провайдер для staging/preview (API_CONTRACT §7). Состояние — в Redis, вне схемы БД.
 * Создаётся только при APP_ENV=staging|preview, иначе бросает — в production/development не регистрируется.
 */
export class FakeSportsProvider implements SportsProvider {
  constructor(
    appEnv: AppEnv,
    private readonly store: FakeProviderStore,
    private readonly key: string = FAKE_PROVIDER_KEY,
  ) {
    if (!isSimulatorEnabled(appEnv)) {
      throw new Error(`FakeSportsProvider is disabled for APP_ENV=${appEnv}`);
    }
  }

  providerName(_sport: Sport): string {
    return FAKE_PROVIDER_NAME;
  }

  /** Задать/заменить фикстуру (PUT /api/staging/simulator/provider/fixtures/:externalId). Валидирует Zod. */
  async setFixture(externalId: string, input: FakeFixtureInput): Promise<void> {
    const parsed = simulatorProviderFixtureSchema.parse(input);
    await this.store.hset(this.key, externalId, JSON.stringify(parsed));
  }

  async clear(): Promise<void> {
    await this.store.del(this.key);
  }

  private toFixture(externalId: string, json: string): ProviderFixture | null {
    let raw: unknown;
    try {
      raw = JSON.parse(json);
    } catch {
      return null;
    }
    const r = simulatorProviderFixtureSchema.safeParse(raw);
    if (!r.success) return null;
    const f = r.data;
    return {
      provider: FAKE_PROVIDER_NAME,
      externalId,
      sport: f.sport,
      league: f.league,
      home: f.home,
      away: f.away,
      startsAt: f.startsAt ? new Date(f.startsAt) : null,
      status: f.status,
      winner: f.winner ?? null,
      homeScore: f.homeScore ?? null,
      awayScore: f.awayScore ?? null,
    };
  }

  private async all(): Promise<ProviderFixture[]> {
    const h = await this.store.hgetall(this.key);
    return Object.entries(h)
      .map(([id, json]) => this.toFixture(id, json))
      .filter((f): f is ProviderFixture => f !== null)
      .sort((a, b) => a.externalId.localeCompare(b.externalId));
  }

  async fetchFixtures(q: FixtureQuery): Promise<ProviderFixture[]> {
    const league = q.league?.toLowerCase();
    return (await this.all()).filter(
      (f) =>
        f.sport === q.sport &&
        f.startsAt !== null &&
        f.startsAt >= q.from &&
        f.startsAt <= q.to &&
        (!league || f.league.toLowerCase().includes(league)),
    );
  }

  async fetchByExternalIds(sport: Sport, ids: string[]): Promise<ProviderFixture[]> {
    const want = new Set(ids);
    return (await this.all()).filter((f) => f.sport === sport && want.has(f.externalId));
  }
}
