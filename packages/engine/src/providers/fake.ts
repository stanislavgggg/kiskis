import {
  isSimulatorEnabled,
  simulatorProviderCompetitionSchema,
  simulatorProviderFixtureSchema,
  type AppEnv,
  type Sport,
} from '@kiskis/shared';
import type { z } from 'zod';
import { unlimitedQuota, type QuotaGate } from '../quota';
import type {
  CallOpts,
  CompetitionFixturesQuery,
  CompetitionSearchQuery,
  FixtureQuery,
  ProviderCompetition,
  ProviderFixture,
  SportsProvider,
} from './types';

/** Минимальный Redis (совместим с ioredis): хеш `externalId → JSON`. */
export interface FakeProviderStore {
  hget(key: string, field: string): Promise<string | null>;
  hset(key: string, field: string, value: string): Promise<unknown>;
  hgetall(key: string): Promise<Record<string, string>>;
  del(key: string): Promise<unknown>;
}

export const FAKE_PROVIDER_KEY = 'fake-provider:fixtures';
export const FAKE_PROVIDER_COMPETITIONS_KEY = 'fake-provider:competitions';
export const FAKE_PROVIDER_NAME = 'fake';

export type FakeFixtureInput = z.input<typeof simulatorProviderFixtureSchema>;
export type FakeCompetitionInput = z.input<typeof simulatorProviderCompetitionSchema>;

/**
 * Fake-провайдер для staging/preview (API_CONTRACT §7). Состояние — в Redis, вне схемы БД.
 * Создаётся только при APP_ENV=staging|preview, иначе бросает — в production/development не регистрируется.
 * Каждый вызов метода провайдера — один запрос в счётчике квоты (`fake`).
 */
export class FakeSportsProvider implements SportsProvider {
  constructor(
    appEnv: AppEnv,
    private readonly store: FakeProviderStore,
    private readonly key: string = FAKE_PROVIDER_KEY,
    private readonly quota: QuotaGate = unlimitedQuota,
    private readonly competitionsKey: string = FAKE_PROVIDER_COMPETITIONS_KEY,
  ) {
    if (!isSimulatorEnabled(appEnv)) {
      throw new Error(`FakeSportsProvider is disabled for APP_ENV=${appEnv}`);
    }
  }

  providerName(_sport: Sport): string {
    return FAKE_PROVIDER_NAME;
  }

  private count(opts?: CallOpts): Promise<void> {
    return this.quota.acquire(FAKE_PROVIDER_NAME, opts?.priority ?? 'normal');
  }

  /** Задать/заменить фикстуру (PUT /api/staging/simulator/provider/fixtures/:externalId). Валидирует Zod. */
  async setFixture(externalId: string, input: FakeFixtureInput): Promise<void> {
    const parsed = simulatorProviderFixtureSchema.parse(input);
    await this.store.hset(this.key, externalId, JSON.stringify(parsed));
  }

  /** Задать соревнование каталога (PUT /api/staging/simulator/provider/competitions/:externalId). */
  async setCompetition(externalId: string, input: FakeCompetitionInput): Promise<void> {
    const parsed = simulatorProviderCompetitionSchema.parse(input);
    await this.store.hset(this.competitionsKey, externalId, JSON.stringify(parsed));
  }

  async clear(): Promise<void> {
    await this.store.del(this.key);
    await this.store.del(this.competitionsKey);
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
      competitionExternalId: f.competitionExternalId ?? null,
      season: f.season ?? null,
      stage: f.stage ?? null,
      venue: f.venue ?? null,
    };
  }

  private async all(): Promise<ProviderFixture[]> {
    const h = await this.store.hgetall(this.key);
    return Object.entries(h)
      .map(([id, json]) => this.toFixture(id, json))
      .filter((f): f is ProviderFixture => f !== null)
      .sort((a, b) => a.externalId.localeCompare(b.externalId));
  }

  private async allCompetitions(): Promise<ProviderCompetition[]> {
    const h = await this.store.hgetall(this.competitionsKey);
    const out: ProviderCompetition[] = [];
    for (const [externalId, json] of Object.entries(h)) {
      let raw: unknown;
      try {
        raw = JSON.parse(json);
      } catch {
        continue;
      }
      const r = simulatorProviderCompetitionSchema.safeParse(raw);
      if (!r.success) continue;
      out.push({
        provider: FAKE_PROVIDER_NAME,
        externalId,
        sport: r.data.sport,
        type: r.data.type,
        name: r.data.name,
        country: r.data.country ?? null,
        logoUrl: r.data.logoUrl ?? null,
        currentSeason: r.data.currentSeason,
      });
    }
    return out.sort((a, b) => a.externalId.localeCompare(b.externalId));
  }

  async fetchFixtures(q: FixtureQuery, opts?: CallOpts): Promise<ProviderFixture[]> {
    await this.count(opts);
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

  async fetchByExternalIds(
    sport: Sport,
    ids: string[],
    opts?: CallOpts,
  ): Promise<ProviderFixture[]> {
    await this.count(opts);
    const want = new Set(ids);
    return (await this.all()).filter((f) => f.sport === sport && want.has(f.externalId));
  }

  async searchCompetitions(
    q: CompetitionSearchQuery,
    opts?: CallOpts,
  ): Promise<ProviderCompetition[]> {
    await this.count(opts);
    const name = q.name?.toLowerCase();
    const country = q.country?.toLowerCase();
    return (await this.allCompetitions()).filter(
      (c) =>
        c.sport === q.sport &&
        (!q.type || c.type === q.type) &&
        (!name || c.name.toLowerCase().includes(name)) &&
        (!country || (c.country ?? '').toLowerCase().includes(country)),
    );
  }

  async getCompetition(
    sport: Sport,
    externalId: string,
    opts?: CallOpts,
  ): Promise<ProviderCompetition | null> {
    await this.count(opts);
    return (
      (await this.allCompetitions()).find(
        (c) => c.sport === sport && c.externalId === externalId,
      ) ?? null
    );
  }

  async fetchCompetitionFixtures(
    q: CompetitionFixturesQuery,
    opts?: CallOpts,
  ): Promise<ProviderFixture[]> {
    await this.count(opts);
    return (await this.all()).filter(
      (f) =>
        f.sport === q.sport &&
        f.competitionExternalId === q.competitionExternalId &&
        f.season === q.season &&
        f.startsAt !== null &&
        f.startsAt >= q.from &&
        f.startsAt <= q.to,
    );
  }
}
