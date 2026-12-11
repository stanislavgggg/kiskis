import { POSTPONE_GRACE_HOURS } from './config';
import type { Pick, Sport } from './schemas/common';
import { PROVIDER_STATUSES } from './schemas/simulator';

/** Нормализованный статус провайдера (SPEC §9 п.8; совпадает с fixture-схемой симулятора). */
export type ProviderStatus = (typeof PROVIDER_STATUSES)[number];

/**
 * Коды API-Sports (поле `status.short`) → нормализованный статус.
 * API-Football: TBD NS 1H HT 2H ET BT P SUSP INT FT AET PEN PST CANC ABD AWD WO LIVE.
 * API-Basketball: NS Q1 Q2 Q3 Q4 OT BT HT FT AOT POST CANC SUSP AWD ABD.
 * Неизвестный код в таблице отсутствует — `mapApiSportsStatus` вернёт `null`, матч не трогаем.
 */
export const API_SPORTS_STATUS_MAP: Readonly<Record<string, ProviderStatus>> = {
  // scheduled / not started
  TBD: 'SCHEDULED',
  NS: 'SCHEDULED',
  // in play (таймы, перерыв, овертайм, серия пенальти)
  '1H': 'LIVE',
  HT: 'LIVE',
  '2H': 'LIVE',
  ET: 'LIVE',
  BT: 'LIVE',
  P: 'LIVE',
  INT: 'LIVE',
  LIVE: 'LIVE',
  Q1: 'LIVE',
  Q2: 'LIVE',
  Q3: 'LIVE',
  Q4: 'LIVE',
  OT: 'LIVE',
  // finished (в т.ч. после овертайма / пенальти)
  FT: 'FINISHED',
  AET: 'FINISHED',
  PEN: 'FINISHED',
  AOT: 'FINISHED',
  // postponed / suspended
  PST: 'POSTPONED',
  POST: 'POSTPONED',
  SUSP: 'SUSPENDED',
  // cancelled / abandoned / awarded
  CANC: 'CANCELLED',
  ABD: 'ABANDONED',
  AWD: 'AWARDED',
  WO: 'AWARDED',
};

export function mapApiSportsStatus(short: string | null | undefined): ProviderStatus | null {
  if (!short) return null;
  return API_SPORTS_STATUS_MAP[short.toUpperCase()] ?? null;
}

export type MatchStatusValue = 'SCHEDULED' | 'LIVE' | 'FINISHED' | 'CANCELLED';

export interface ProviderFixtureResult {
  status: ProviderStatus;
  startsAt: Date | null;
  winner?: Pick | null;
  homeScore?: number | null;
  awayScore?: number | null;
}

export interface CurrentMatchTimes {
  startsAt: Date;
  originalStartsAt: Date | null;
}

export interface ResolvedMatchState {
  status: MatchStatusValue;
  startsAt: Date;
  originalStartsAt: Date | null;
  winner: Pick | null;
  homeScore: number | null;
  awayScore: number | null;
  /** true, если матч перенесён по postponed/suspended в пределах порога (SPEC §9 п.8). */
  postponed: boolean;
}

/** Победитель по счёту. Баскетбол: ничьей нет → `null` (результат ещё не определён). */
export function winnerFromScore(
  sport: Sport,
  homeScore: number | null | undefined,
  awayScore: number | null | undefined,
): Pick | null {
  if (homeScore == null || awayScore == null) return null;
  if (homeScore > awayScore) return 'HOME';
  if (awayScore > homeScore) return 'AWAY';
  return sport === 'FOOTBALL' ? 'DRAW' : null;
}

const HOUR_MS = 3_600_000;

/**
 * Применяет правила SPEC §9 п.8 к снимку матча от провайдера.
 * Возвращает целевое состояние матча; `null` — провайдер дал противоречивые данные (например,
 * FINISHED без определимого результата), матч не меняем.
 * Граница порога включительна: новое время ровно `original + 48 ч` — ещё перенос.
 */
export function resolveMatchState(
  sport: Sport,
  fixture: ProviderFixtureResult,
  current: CurrentMatchTimes,
  graceHours: number = POSTPONE_GRACE_HOURS,
): ResolvedMatchState | null {
  const base = {
    startsAt: current.startsAt,
    originalStartsAt: current.originalStartsAt,
    winner: null,
    homeScore: null,
    awayScore: null,
    postponed: false,
  } as const;
  const hasScore = fixture.homeScore != null && fixture.awayScore != null;
  // Время провайдер может уточнять и у обычного матча; перенос по postponed — отдельная ветка ниже.
  const startsAt = fixture.startsAt ?? current.startsAt;

  switch (fixture.status) {
    case 'SCHEDULED':
    case 'LIVE':
      return {
        ...base,
        status: fixture.status,
        startsAt,
        homeScore: hasScore ? fixture.homeScore! : null,
        awayScore: hasScore ? fixture.awayScore! : null,
      };
    case 'FINISHED':
    case 'AWARDED': {
      const winner = fixture.winner ?? winnerFromScore(sport, fixture.homeScore, fixture.awayScore);
      if (winner === null || (sport === 'BASKETBALL' && winner === 'DRAW')) {
        // AWARDED без результата → CANCELLED; FINISHED без результата — данные неполные, ждём.
        return fixture.status === 'AWARDED' ? { ...base, status: 'CANCELLED' } : null;
      }
      return {
        ...base,
        status: 'FINISHED',
        startsAt,
        winner,
        homeScore: hasScore ? fixture.homeScore! : null,
        awayScore: hasScore ? fixture.awayScore! : null,
      };
    }
    case 'CANCELLED':
    case 'ABANDONED':
      return { ...base, status: 'CANCELLED' };
    case 'POSTPONED':
    case 'SUSPENDED': {
      const original = current.originalStartsAt ?? current.startsAt;
      const limit = original.getTime() + graceHours * HOUR_MS;
      if (fixture.startsAt && fixture.startsAt.getTime() <= limit) {
        const moved = fixture.startsAt.getTime() !== current.startsAt.getTime();
        return {
          ...base,
          status: 'SCHEDULED',
          startsAt: fixture.startsAt,
          originalStartsAt: moved ? original : current.originalStartsAt,
          postponed: true,
        };
      }
      return { ...base, status: 'CANCELLED' };
    }
  }
}
