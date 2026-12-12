import { mapApiSportsStatus, type CompetitionType, type Pick, type Sport } from '@kiskis/shared';
import { unlimitedQuota, type QuotaGate } from '../quota';
import {
  ProviderError,
  type CallOpts,
  type CompetitionFixturesQuery,
  type CompetitionSearchQuery,
  type FixtureQuery,
  type ProviderCompetition,
  type ProviderFixture,
  type SportsProvider,
} from './types';

const HOSTS: Record<Sport, string> = {
  FOOTBALL: 'https://v3.football.api-sports.io',
  BASKETBALL: 'https://v1.basketball.api-sports.io',
};
const NAMES: Record<Sport, string> = {
  FOOTBALL: 'api-sports:football',
  BASKETBALL: 'api-sports:basketball',
};
const MAX_WINDOW_DAYS = 31;
const FOOTBALL_IDS_PER_REQUEST = 20; // ограничение API-Football для `ids=`

export interface ApiSportsOptions {
  /** Ключ API-Sports (env `API_SPORTS_KEY`); в репо не хранится. */
  apiKey: string;
  fetch?: typeof fetch;
  /** Счётчик квоты: каждый HTTP-запрос проходит через него (GGG-117). По умолчанию без счётчика. */
  quota?: QuotaGate;
}

interface Envelope {
  errors?: unknown;
  response?: unknown;
}

const asObj = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
const asNum = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) ? v : null;
const asStr = (v: unknown): string | null => (typeof v === 'string' && v.length > 0 ? v : null);

const idStr = (v: unknown): string | null =>
  typeof v === 'number' || (typeof v === 'string' && v.length > 0) ? String(v) : null;

function parseDate(v: unknown): Date | null {
  const s = asStr(v);
  if (!s) return null;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
}

function ymd(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/** Преобразует элемент ответа API-Football (`/fixtures`) в `ProviderFixture`; `null`, если статус неизвестен. */
export function parseFootballFixture(raw: unknown): ProviderFixture | null {
  const r = asObj(raw);
  const fixture = asObj(r.fixture);
  const teams = asObj(r.teams);
  const home = asObj(teams.home);
  const away = asObj(teams.away);
  const goals = asObj(r.goals);
  const status = mapApiSportsStatus(asStr(asObj(fixture.status).short));
  const id = fixture.id;
  const homeName = asStr(home.name);
  const awayName = asStr(away.name);
  if (status === null || (typeof id !== 'number' && typeof id !== 'string')) return null;
  if (!homeName || !awayName) return null;
  // Победитель — по итоговому результату провайдера (в т.ч. после ET / пенальти).
  let winner: Pick | null = null;
  if (home.winner === true) winner = 'HOME';
  else if (away.winner === true) winner = 'AWAY';
  else if (home.winner === false && away.winner === false) winner = 'DRAW';
  return {
    provider: NAMES.FOOTBALL,
    externalId: String(id),
    sport: 'FOOTBALL',
    league: asStr(asObj(r.league).name) ?? 'Unknown',
    home: homeName,
    away: awayName,
    homeLogoUrl: asStr(home.logo),
    awayLogoUrl: asStr(away.logo),
    startsAt: parseDate(fixture.date),
    status,
    winner,
    homeScore: asNum(goals.home),
    awayScore: asNum(goals.away),
    competitionExternalId: idStr(asObj(r.league).id),
    season: idStr(asObj(r.league).season),
    stage: asStr(asObj(r.league).round),
    venue: asStr(asObj(fixture.venue).name),
  };
}

/** Элемент ответа API-Basketball (`/games`). Ничьей нет — победитель определяется по итоговому счёту. */
export function parseBasketballGame(raw: unknown): ProviderFixture | null {
  const r = asObj(raw);
  const teams = asObj(r.teams);
  const home = asObj(teams.home);
  const away = asObj(teams.away);
  const scores = asObj(r.scores);
  const status = mapApiSportsStatus(asStr(asObj(r.status).short));
  const id = r.id;
  const homeName = asStr(home.name);
  const awayName = asStr(away.name);
  if (status === null || (typeof id !== 'number' && typeof id !== 'string')) return null;
  if (!homeName || !awayName) return null;
  const homeScore = asNum(asObj(scores.home).total);
  const awayScore = asNum(asObj(scores.away).total);
  let winner: Pick | null = null;
  if (homeScore !== null && awayScore !== null && homeScore !== awayScore)
    winner = homeScore > awayScore ? 'HOME' : 'AWAY';
  const ts = asNum(r.timestamp);
  return {
    provider: NAMES.BASKETBALL,
    externalId: String(id),
    sport: 'BASKETBALL',
    league: asStr(asObj(r.league).name) ?? 'Unknown',
    home: homeName,
    away: awayName,
    homeLogoUrl: asStr(home.logo),
    awayLogoUrl: asStr(away.logo),
    startsAt: ts !== null ? new Date(ts * 1000) : parseDate(r.date),
    status,
    winner,
    homeScore,
    awayScore,
    competitionExternalId: idStr(asObj(r.league).id),
    season: idStr(asObj(r.league).season),
    stage: asStr(r.stage) ?? asStr(r.week),
    venue: asStr(asObj(r.venue).name) ?? asStr(r.venue),
  };
}

/**
 * Элемент `/leagues` → соревнование. API-Football: `{ league: { id, name, type, logo }, country: { name }, seasons: [{ year, current }] }`;
 * API-Basketball: `{ id, name, type, logo, country: { name }, seasons: [{ season }] }`.
 * Текущий сезон: football — `current = true`; basketball — максимальный сезон (флага `current` нет).
 */
export function parseCompetition(sport: Sport, raw: unknown): ProviderCompetition | null {
  const r = asObj(raw);
  const league = sport === 'FOOTBALL' ? asObj(r.league) : r;
  const id = idStr(league.id);
  const name = asStr(league.name);
  if (!id || !name) return null;
  const type: CompetitionType = asStr(league.type)?.toLowerCase() === 'cup' ? 'CUP' : 'LEAGUE';
  const seasons = Array.isArray(r.seasons) ? r.seasons.map(asObj) : [];
  let currentSeason: string | null = null;
  if (sport === 'FOOTBALL') {
    const cur = seasons.find((x) => x.current === true);
    currentSeason = cur ? idStr(cur.year) : null;
  } else {
    const all = seasons.map((x) => idStr(x.season)).filter((x): x is string => x !== null);
    currentSeason = all.length ? all.sort().at(-1)! : null;
  }
  return {
    provider: NAMES[sport],
    externalId: id,
    sport,
    type,
    name,
    country: asStr(asObj(r.country).name),
    logoUrl: asStr(league.logo),
    currentSeason,
  };
}

export class ApiSportsProvider implements SportsProvider {
  private readonly fetchFn: typeof fetch;
  private readonly apiKey: string;
  private readonly quota: QuotaGate;

  constructor(opts: ApiSportsOptions) {
    if (!opts.apiKey) throw new ProviderError('API_SPORTS_KEY is required for ApiSportsProvider');
    this.apiKey = opts.apiKey;
    this.fetchFn = opts.fetch ?? fetch;
    this.quota = opts.quota ?? unlimitedQuota;
  }

  providerName(sport: Sport): string {
    return NAMES[sport];
  }

  /** Один HTTP-запрос: сначала счётчик квоты (исчерпана → `QuotaExhaustedError`, запроса нет). */
  private async get(
    sport: Sport,
    path: string,
    params: Record<string, string>,
    opts?: CallOpts,
  ): Promise<unknown[]> {
    await this.quota.acquire(NAMES[sport], opts?.priority ?? 'normal');
    const url = new URL(path, HOSTS[sport]);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    const res = await this.fetchFn(url, { headers: { 'x-apisports-key': this.apiKey } });
    const remaining = Number(res.headers?.get?.('x-ratelimit-requests-remaining'));
    if (
      res.headers?.get?.('x-ratelimit-requests-remaining') != null &&
      Number.isFinite(remaining)
    ) {
      await this.quota.reportRemaining(NAMES[sport], remaining).catch(() => {});
    }
    if (!res.ok) throw new ProviderError(`API-Sports ${sport} ${path}: HTTP ${res.status}`);
    const body = (await res.json()) as Envelope;
    const errs = body.errors;
    const hasErrors = Array.isArray(errs) ? errs.length > 0 : Object.keys(asObj(errs)).length > 0;
    if (hasErrors) throw new ProviderError(`API-Sports ${sport} ${path}: ${JSON.stringify(errs)}`);
    return Array.isArray(body.response) ? body.response : [];
  }

  private parse(sport: Sport, raw: unknown): ProviderFixture | null {
    return sport === 'FOOTBALL' ? parseFootballFixture(raw) : parseBasketballGame(raw);
  }

  async fetchFixtures(q: FixtureQuery, opts?: CallOpts): Promise<ProviderFixture[]> {
    const days: string[] = [];
    for (
      let d = new Date(
        Date.UTC(q.from.getUTCFullYear(), q.from.getUTCMonth(), q.from.getUTCDate()),
      );
      d.getTime() <= q.to.getTime() && days.length < MAX_WINDOW_DAYS;
      d = new Date(d.getTime() + 86_400_000)
    )
      days.push(ymd(d));
    const path = q.sport === 'FOOTBALL' ? '/fixtures' : '/games';
    const league = q.league?.toLowerCase();
    const out: ProviderFixture[] = [];
    for (const day of days) {
      for (const raw of await this.get(q.sport, path, { date: day }, opts)) {
        const f = this.parse(q.sport, raw);
        if (!f || !f.startsAt) continue;
        if (f.startsAt < q.from || f.startsAt > q.to) continue;
        if (league && !f.league.toLowerCase().includes(league)) continue;
        out.push(f);
      }
    }
    return out;
  }

  async fetchByExternalIds(
    sport: Sport,
    ids: string[],
    opts?: CallOpts,
  ): Promise<ProviderFixture[]> {
    const out: ProviderFixture[] = [];
    if (sport === 'FOOTBALL') {
      for (let i = 0; i < ids.length; i += FOOTBALL_IDS_PER_REQUEST) {
        const chunk = ids.slice(i, i + FOOTBALL_IDS_PER_REQUEST);
        for (const raw of await this.get(sport, '/fixtures', { ids: chunk.join('-') }, opts)) {
          const f = parseFootballFixture(raw);
          if (f) out.push(f);
        }
      }
    } else {
      for (const id of ids) {
        for (const raw of await this.get(sport, '/games', { id }, opts)) {
          const f = parseBasketballGame(raw);
          if (f) out.push(f);
        }
      }
    }
    return out;
  }

  /** Каталог: `/leagues` (football — `search`, `country`, `type`; basketball — то же). 1 запрос. */
  async searchCompetitions(
    q: CompetitionSearchQuery,
    opts?: CallOpts,
  ): Promise<ProviderCompetition[]> {
    const params: Record<string, string> = {};
    if (q.name) params.search = q.name;
    if (q.country) params.country = q.country;
    if (q.type) params.type = q.type.toLowerCase();
    const out: ProviderCompetition[] = [];
    for (const raw of await this.get(q.sport, '/leagues', params, opts)) {
      const c = parseCompetition(q.sport, raw);
      if (!c) continue;
      if (q.type && c.type !== q.type) continue;
      out.push(c);
    }
    return out;
  }

  async getCompetition(
    sport: Sport,
    externalId: string,
    opts?: CallOpts,
  ): Promise<ProviderCompetition | null> {
    for (const raw of await this.get(sport, '/leagues', { id: externalId }, opts)) {
      const c = parseCompetition(sport, raw);
      if (c && c.externalId === externalId) return c;
    }
    return null;
  }

  /**
   * Матчи соревнования за сезон — один запрос. Football: `/fixtures?league&season&from&to`;
   * basketball: `/games?league&season` (окно фильтруется на нашей стороне).
   */
  async fetchCompetitionFixtures(
    q: CompetitionFixturesQuery,
    opts?: CallOpts,
  ): Promise<ProviderFixture[]> {
    const base = { league: q.competitionExternalId, season: q.season };
    const raws =
      q.sport === 'FOOTBALL'
        ? await this.get(q.sport, '/fixtures', { ...base, from: ymd(q.from), to: ymd(q.to) }, opts)
        : await this.get(q.sport, '/games', base, opts);
    const out: ProviderFixture[] = [];
    for (const raw of raws) {
      const f = this.parse(q.sport, raw);
      if (!f || !f.startsAt) continue;
      if (f.startsAt < q.from || f.startsAt > q.to) continue;
      out.push({
        ...f,
        competitionExternalId: f.competitionExternalId ?? q.competitionExternalId,
        season: f.season ?? q.season,
      });
    }
    return out;
  }
}
