import type { Pick, ProviderStatus, Sport } from '@kiskis/shared';

/** Снимок матча в терминах провайдера (уже нормализованный статус). */
export interface ProviderFixture {
  /** "api-sports:football" | "api-sports:basketball" | "fake" — значение `Match.provider`. */
  provider: string;
  externalId: string;
  sport: Sport;
  league: string;
  home: string;
  away: string;
  homeLogoUrl?: string | null;
  awayLogoUrl?: string | null;
  /** `null` — время неизвестно (например, перенос без новой даты). */
  startsAt: Date | null;
  status: ProviderStatus;
  winner?: Pick | null;
  homeScore?: number | null;
  awayScore?: number | null;
}

export interface FixtureQuery {
  sport: Sport;
  /** Фильтр по названию лиги (регистр не важен, вхождение подстроки). */
  league?: string;
  from: Date;
  to: Date;
}

/** Источник спортивных данных (SPEC §2.3). Реализации: ApiSportsProvider, FakeSportsProvider. */
export interface SportsProvider {
  /** Значение `Match.provider` для вида спорта. */
  providerName(sport: Sport): string;
  /** Матчи в окне времени (для импорта). */
  fetchFixtures(query: FixtureQuery): Promise<ProviderFixture[]>;
  /** Актуальное состояние уже известных матчей (для синка). Отсутствующие в ответе id пропускаются. */
  fetchByExternalIds(sport: Sport, externalIds: string[]): Promise<ProviderFixture[]>;
}

export class ProviderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ProviderError';
  }
}
