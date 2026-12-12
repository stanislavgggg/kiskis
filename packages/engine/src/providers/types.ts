import type { CompetitionType, Pick, ProviderStatus, Sport } from '@kiskis/shared';
import type { QuotaPriority } from '../quota';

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
  /** GGG-117: id соревнования у провайдера (для привязки `Match.competitionId`). */
  competitionExternalId?: string | null;
  season?: string | null;
  stage?: string | null;
  venue?: string | null;
}

export interface FixtureQuery {
  sport: Sport;
  /** Фильтр по названию лиги (регистр не важен, вхождение подстроки). */
  league?: string;
  from: Date;
  to: Date;
}

/** Лига/кубок в каталоге провайдера (GGG-117). */
export interface ProviderCompetition {
  provider: string;
  externalId: string;
  sport: Sport;
  type: CompetitionType;
  name: string;
  country: string | null;
  logoUrl: string | null;
  /** Текущий сезон по данным провайдера; `null` — не сообщён. */
  currentSeason: string | null;
}

export interface CompetitionSearchQuery {
  sport: Sport;
  country?: string;
  name?: string;
  type?: CompetitionType;
}

export interface CompetitionFixturesQuery {
  sport: Sport;
  competitionExternalId: string;
  season: string;
  from: Date;
  to: Date;
}

/** Параметры вызова: приоритет в счётчике квоты (по умолчанию `normal`). */
export interface CallOpts {
  priority?: QuotaPriority;
}

/** Источник спортивных данных (SPEC §2.3). Реализации: ApiSportsProvider, FakeSportsProvider. */
export interface SportsProvider {
  /** Значение `Match.provider` для вида спорта. */
  providerName(sport: Sport): string;
  /** Матчи в окне времени (для импорта). */
  fetchFixtures(query: FixtureQuery, opts?: CallOpts): Promise<ProviderFixture[]>;
  /** Актуальное состояние уже известных матчей (для синка). Отсутствующие в ответе id пропускаются. */
  fetchByExternalIds(
    sport: Sport,
    externalIds: string[],
    opts?: CallOpts,
  ): Promise<ProviderFixture[]>;
  /** Каталог: поиск лиг и кубков (GGG-117). */
  searchCompetitions(
    query: CompetitionSearchQuery,
    opts?: CallOpts,
  ): Promise<ProviderCompetition[]>;
  /** Одно соревнование с текущим сезоном; `null` — провайдер не знает такой id. */
  getCompetition(
    sport: Sport,
    externalId: string,
    opts?: CallOpts,
  ): Promise<ProviderCompetition | null>;
  /** Матчи соревнования за сезон в окне времени — один запрос (GGG-117). */
  fetchCompetitionFixtures(
    query: CompetitionFixturesQuery,
    opts?: CallOpts,
  ): Promise<ProviderFixture[]>;
}

export class ProviderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ProviderError';
  }
}
