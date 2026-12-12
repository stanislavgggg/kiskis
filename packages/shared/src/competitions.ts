import { z } from 'zod';
import type { Sport } from './schemas/common';

/** Окно автоподтягивания матчей соревнования (SPEC §10.3): `[now − 7 д, now + 30 д]`, границы включительно. */
export const COMPETITION_IMPORT_PAST_DAYS = 7;
export const COMPETITION_IMPORT_FUTURE_DAYS = 30;
const DAY_MS = 86_400_000;

export function competitionImportWindow(now: Date): { from: Date; to: Date } {
  return {
    from: new Date(now.getTime() - COMPETITION_IMPORT_PAST_DAYS * DAY_MS),
    to: new Date(now.getTime() + COMPETITION_IMPORT_FUTURE_DAYS * DAY_MS),
  };
}

/** Догоняющий запуск импорта: соревнование не синхронизировалось более 24 ч (или никогда). */
export const COMPETITION_IMPORT_STALE_HOURS = 24;
export function isCompetitionImportStale(lastSyncedAt: Date | null, now: Date): boolean {
  if (!lastSyncedAt) return true;
  return now.getTime() - lastSyncedAt.getTime() > COMPETITION_IMPORT_STALE_HOURS * 3_600_000;
}

/** Порог причины очереди `RESULT_OVERDUE`, минуты (API_CONTRACT «Очередь Требует внимания»). */
export const ATTENTION_RESULT_OVERDUE_MINUTES = 180;
/** Максимум матчей в массовом действии. */
export const BULK_MAX_MATCHES = 50;
/** Максимум дней в виде по дням. */
export const MATCH_DAYS_MAX_RANGE = 62;

export const competitionTypeSchema = z.enum(['LEAGUE', 'CUP']);
export type CompetitionType = z.infer<typeof competitionTypeSchema>;
export const competitionSyncErrorSchema = z.enum(['PROVIDER_ERROR', 'PROVIDER_QUOTA_EXHAUSTED']);
export type CompetitionSyncError = z.infer<typeof competitionSyncErrorSchema>;

/** Сезон соревнования: `2026` (API-Football) или `2026-2027` (API-Basketball). */
export const SEASON_REGEX = /^\d{4}(-\d{4})?$/;
export const seasonSchema = z.string().regex(SEASON_REGEX);

export interface DefaultCompetition {
  sport: Sport;
  externalId: string;
  type: CompetitionType;
  name: string;
  country: string;
}

/**
 * Набор соревнований по умолчанию (SPEC §10.2). Типизированная константа, не БД и не JSON-конфиг.
 * Ключ — семейство провайдера: `api-sports` (имя провайдера `api-sports:football|basketball`) или `fake`.
 * Id лиг API-Sports — сверить с `/leagues?id=` при подключении ключа.
 */
export const DEFAULT_COMPETITIONS: Readonly<Record<'api-sports' | 'fake', DefaultCompetition[]>> = {
  'api-sports': [
    {
      sport: 'FOOTBALL',
      externalId: '39',
      type: 'LEAGUE',
      name: 'Premier League',
      country: 'England',
    },
    { sport: 'FOOTBALL', externalId: '140', type: 'LEAGUE', name: 'La Liga', country: 'Spain' },
    { sport: 'FOOTBALL', externalId: '135', type: 'LEAGUE', name: 'Serie A', country: 'Italy' },
    { sport: 'FOOTBALL', externalId: '78', type: 'LEAGUE', name: 'Bundesliga', country: 'Germany' },
    { sport: 'FOOTBALL', externalId: '61', type: 'LEAGUE', name: 'Ligue 1', country: 'France' },
    {
      sport: 'FOOTBALL',
      externalId: '2',
      type: 'CUP',
      name: 'UEFA Champions League',
      country: 'World',
    },
    {
      sport: 'FOOTBALL',
      externalId: '3',
      type: 'CUP',
      name: 'UEFA Europa League',
      country: 'World',
    },
    {
      sport: 'FOOTBALL',
      externalId: '848',
      type: 'CUP',
      name: 'UEFA Europa Conference League',
      country: 'World',
    },
    { sport: 'BASKETBALL', externalId: '12', type: 'LEAGUE', name: 'NBA', country: 'USA' },
    {
      sport: 'BASKETBALL',
      externalId: '120',
      type: 'LEAGUE',
      name: 'EuroLeague',
      country: 'Europe',
    },
  ],
  fake: [
    {
      sport: 'FOOTBALL',
      externalId: 'fake-epl',
      type: 'LEAGUE',
      name: 'Seed Premier',
      country: 'England',
    },
    {
      sport: 'FOOTBALL',
      externalId: 'fake-ucl',
      type: 'CUP',
      name: 'Seed Champions Cup',
      country: 'World',
    },
    {
      sport: 'BASKETBALL',
      externalId: 'fake-nba',
      type: 'LEAGUE',
      name: 'Seed Hoops League',
      country: 'USA',
    },
  ],
};

/** Поля матча, изменения которых пишет `MatchSyncLog` (API_CONTRACT §8). */
export const MATCH_SYNC_FIELDS = [
  'status',
  'winner',
  'homeScore',
  'awayScore',
  'startsAt',
  'originalStartsAt',
  'league',
  'home',
  'away',
  'homeLogoUrl',
  'awayLogoUrl',
  'competitionId',
  'season',
  'stage',
  'venue',
] as const;
export const matchSyncChangesSchema = z.record(
  z.enum(MATCH_SYNC_FIELDS),
  z.object({ from: z.unknown(), to: z.unknown() }),
);
export type MatchSyncChanges = z.infer<typeof matchSyncChangesSchema>;

export const SYNC_TRIGGERS = [
  'LIVE_SYNC',
  'DAILY_IMPORT',
  'COMPETITION_SYNC',
  'MATCH_IMPORT',
  'MATCH_RESYNC',
  'SIMULATOR',
] as const;
export type SyncTriggerName = (typeof SYNC_TRIGGERS)[number];

// ---- Очередь «Требует внимания» ----
export const ATTENTION_REASONS = [
  'RESULT_OVERDUE',
  'PROVIDER_POSTPONED',
  'PROVIDER_MISMATCH',
  'CANCELLED_IN_ACTIVE_ROUND',
  'ROUND_NEEDS_DECISION',
] as const;
export const attentionReasonSchema = z.enum(ATTENTION_REASONS);
export type AttentionReason = z.infer<typeof attentionReasonSchema>;

export interface AttentionInput {
  status: 'SCHEDULED' | 'LIVE' | 'FINISHED' | 'CANCELLED';
  startsAt: Date;
  winner: string | null;
  homeScore: number | null;
  awayScore: number | null;
  providerStatus: string | null;
  providerWinner: string | null;
  providerHomeScore: number | null;
  providerAwayScore: number | null;
  round: {
    status: 'PENDING' | 'LOCKED' | 'SETTLED';
    needsAdminDecision: boolean;
    tournamentStatus: 'DRAFT' | 'OPEN' | 'RUNNING' | 'FINISHED';
  } | null;
}

/** Причины очереди по `Clock.now()` (API_CONTRACT «Очередь Требует внимания»). Чистая функция. */
export function computeAttentionReasons(m: AttentionInput, now: Date): AttentionReason[] {
  const out: AttentionReason[] = [];
  const active = m.round && (m.round.status === 'PENDING' || m.round.status === 'LOCKED');

  if (
    (m.status === 'SCHEDULED' || m.status === 'LIVE') &&
    m.startsAt.getTime() <= now.getTime() - ATTENTION_RESULT_OVERDUE_MINUTES * 60_000
  )
    out.push('RESULT_OVERDUE');

  if (
    (m.providerStatus === 'POSTPONED' || m.providerStatus === 'SUSPENDED') &&
    m.status !== 'FINISHED' &&
    m.status !== 'CANCELLED'
  )
    out.push('PROVIDER_POSTPONED');

  let mismatch = false;
  if (m.providerStatus === 'FINISHED' && m.providerWinner !== null) {
    const scoresKnown =
      m.homeScore !== null &&
      m.awayScore !== null &&
      m.providerHomeScore !== null &&
      m.providerAwayScore !== null;
    mismatch =
      m.status !== 'FINISHED' ||
      m.winner !== m.providerWinner ||
      (scoresKnown && (m.homeScore !== m.providerHomeScore || m.awayScore !== m.providerAwayScore));
  } else if (
    (m.providerStatus === 'CANCELLED' ||
      m.providerStatus === 'ABANDONED' ||
      (m.providerStatus === 'AWARDED' && m.providerWinner === null)) &&
    m.status !== 'CANCELLED'
  ) {
    mismatch = true;
  }
  if (mismatch) out.push('PROVIDER_MISMATCH');

  if (
    m.status === 'CANCELLED' &&
    active &&
    (m.round!.tournamentStatus === 'OPEN' || m.round!.tournamentStatus === 'RUNNING')
  )
    out.push('CANCELLED_IN_ACTIVE_ROUND');

  if (active && m.round!.needsAdminDecision) out.push('ROUND_NEEDS_DECISION');
  return out;
}
