import type { z } from 'zod';
import type {
  Pick,
  Sport,
  eliminationReasonSchema,
  entryStatusSchema,
  matchStatusSchema,
  roundStatusSchema,
  tournamentStatusSchema,
} from './schemas/common';
type EntryStatus = z.infer<typeof entryStatusSchema>;
type EliminationReason = z.infer<typeof eliminationReasonSchema>;
type MatchStatus = z.infer<typeof matchStatusSchema>;
type RoundStatus = z.infer<typeof roundStatusSchema>;
type TournamentStatus = z.infer<typeof tournamentStatusSchema>;
import {
  LOCK_PENDING_WARN_MINUTES,
  READINESS_FIRST_LOCK_MIN_MINUTES,
  computeHoldReason,
  type RoundBlockerCode,
  type RoundHoldReason,
} from './schemas/live';

// Чистые правила Stage 2 (SPEC §11.4–11.5, API_CONTRACT §6 «Мастер турнира и прогресс раундов»).
// Только данные и `now` от Clock; БД и время здесь не трогаем (AGENTS.md §8).

/** Порог `RESULT_OVERDUE` очереди «Требует внимания», минуты (API_CONTRACT §6 «Match Center»). */
export const ATTENTION_RESULT_OVERDUE_MINUTES = 180;

export type AttentionReason =
  | 'RESULT_OVERDUE'
  | 'PROVIDER_POSTPONED'
  | 'PROVIDER_MISMATCH'
  | 'CANCELLED_IN_ACTIVE_ROUND'
  | 'ROUND_NEEDS_DECISION';

export type SnapshotProviderStatus =
  | 'SCHEDULED'
  | 'LIVE'
  | 'FINISHED'
  | 'POSTPONED'
  | 'SUSPENDED'
  | 'ABANDONED'
  | 'CANCELLED'
  | 'AWARDED';

export interface AttentionMatchInput {
  status: MatchStatus;
  startsAt: Date;
  winner: Pick | null;
  homeScore: number | null;
  awayScore: number | null;
  providerStatus: SnapshotProviderStatus | null;
  providerWinner: Pick | null;
  providerHomeScore: number | null;
  providerAwayScore: number | null;
}

export interface AttentionContext {
  /** Раунд матча; null — матч без раунда. */
  round: { status: RoundStatus; needsAdminDecision: boolean } | null;
  tournamentStatus: TournamentStatus | null;
}

const ATTENTION_ORDER: AttentionReason[] = [
  'RESULT_OVERDUE',
  'PROVIDER_POSTPONED',
  'PROVIDER_MISMATCH',
  'CANCELLED_IN_ACTIVE_ROUND',
  'ROUND_NEEDS_DECISION',
];

function providerSnapshotCancelled(m: AttentionMatchInput): boolean {
  if (m.providerStatus === 'CANCELLED' || m.providerStatus === 'ABANDONED') return true;
  return m.providerStatus === 'AWARDED' && m.providerWinner === null;
}

function providerMismatch(m: AttentionMatchInput): boolean {
  if (providerSnapshotCancelled(m)) return m.status !== 'CANCELLED';
  if (m.providerStatus === 'FINISHED' && m.providerWinner !== null) {
    if (m.status !== 'FINISHED') return true;
    if (m.winner !== m.providerWinner) return true;
    if (
      m.homeScore !== null &&
      m.awayScore !== null &&
      m.providerHomeScore !== null &&
      m.providerAwayScore !== null &&
      (m.homeScore !== m.providerHomeScore || m.awayScore !== m.providerAwayScore)
    )
      return true;
  }
  return false;
}

/** Причины очереди «Требует внимания» (API_CONTRACT §6 «Match Center»); порядок — как в таблице контракта. */
export function computeAttentionReasons(
  m: AttentionMatchInput,
  ctx: AttentionContext,
  now: Date,
): AttentionReason[] {
  const out = new Set<AttentionReason>();
  if (
    (m.status === 'SCHEDULED' || m.status === 'LIVE') &&
    m.startsAt.getTime() <= now.getTime() - ATTENTION_RESULT_OVERDUE_MINUTES * 60_000
  )
    out.add('RESULT_OVERDUE');
  if (
    (m.providerStatus === 'POSTPONED' || m.providerStatus === 'SUSPENDED') &&
    m.status !== 'FINISHED' &&
    m.status !== 'CANCELLED'
  )
    out.add('PROVIDER_POSTPONED');
  if (providerMismatch(m)) out.add('PROVIDER_MISMATCH');
  const active = ctx.round && (ctx.round.status === 'PENDING' || ctx.round.status === 'LOCKED');
  if (
    m.status === 'CANCELLED' &&
    active &&
    (ctx.tournamentStatus === 'OPEN' || ctx.tournamentStatus === 'RUNNING')
  )
    out.add('CANCELLED_IN_ACTIVE_ROUND');
  if (active && ctx.round?.needsAdminDecision) out.add('ROUND_NEEDS_DECISION');
  return ATTENTION_ORDER.filter((r) => out.has(r));
}

// ---------- Участие «в игре» ----------
export interface InPlayEntry {
  status: EntryStatus;
  eliminatedInRound: number | null;
  eliminationReason?: EliminationReason | null;
}

/** «В игре в раунде r» (API_CONTRACT §2.1): ALIVE/WINNER или ELIMINATED с `eliminatedInRound ≥ r.index`. */
export function isInPlayInRound(e: InPlayEntry, roundIndex: number): boolean {
  if (e.status === 'ALIVE' || e.status === 'WINNER') return true;
  return e.eliminatedInRound !== null && e.eliminatedInRound >= roundIndex;
}

// ---------- Блокеры раунда и турнира (прогресс) ----------
export interface BlockerMatchInput extends AttentionMatchInput {
  id: string;
}

export interface RoundBlockerInput {
  status: RoundStatus;
  lockAt: Date;
  needsAdminDecision: boolean;
  matches: BlockerMatchInput[];
}

export interface RoundBlocker {
  code: RoundBlockerCode;
  matchId: string | null;
}

/**
 * Блокеры закрытия/расчёта раунда (таблица API_CONTRACT §6). Вызывать только при `roundBlockersApply`
 * и для не `SETTLED`-раунда — иначе пусто. Порядок: пауза, `LOCK_PENDING`, матчи (`startsAt` ↑, `id` ↑), `SETTLE_PENDING`.
 */
export function computeRoundBlockers(
  round: RoundBlockerInput,
  tournamentStatus: TournamentStatus,
  now: Date,
): RoundBlocker[] {
  if (round.status === 'SETTLED') return [];
  if (tournamentStatus !== 'OPEN' && tournamentStatus !== 'RUNNING') return [];
  const out: RoundBlocker[] = [];
  const hold: RoundHoldReason | null = computeHoldReason(
    round.needsAdminDecision,
    round.matches.map((m) => m.status),
  );
  if (hold === 'ALL_CANCELLED') out.push({ code: 'ON_HOLD_ALL_CANCELLED', matchId: null });
  if (hold === 'MATCH_MOVED') out.push({ code: 'ON_HOLD_MATCH_MOVED', matchId: null });
  if (round.status === 'PENDING' && !hold && now.getTime() >= round.lockAt.getTime())
    out.push({ code: 'LOCK_PENDING', matchId: null });
  if (round.status === 'LOCKED') {
    const sorted = [...round.matches].sort(
      (a, b) => a.startsAt.getTime() - b.startsAt.getTime() || a.id.localeCompare(b.id),
    );
    for (const m of sorted) {
      if (m.status === 'CANCELLED' || m.status === 'FINISHED') continue;
      const reasons = computeAttentionReasons(m, { round, tournamentStatus }, now);
      if (reasons.includes('PROVIDER_POSTPONED')) {
        out.push({ code: 'MATCH_PROVIDER_POSTPONED', matchId: m.id });
      } else if (reasons.includes('RESULT_OVERDUE')) {
        out.push({ code: 'MATCH_RESULT_OVERDUE', matchId: m.id });
      } else if (m.status === 'SCHEDULED' && m.startsAt.getTime() > now.getTime()) {
        out.push({ code: 'MATCH_NOT_STARTED', matchId: m.id });
      } else {
        out.push({ code: 'MATCH_IN_PROGRESS', matchId: m.id });
      }
    }
    const live = round.matches.filter((m) => m.status !== 'CANCELLED');
    if (!hold && live.length > 0 && live.every((m) => m.status === 'FINISHED'))
      out.push({ code: 'SETTLE_PENDING', matchId: null });
  }
  return out;
}

/** Блокеры турнира (прогресс): `NO_ROUNDS`, `NO_OPEN_ROUNDS` (SPEC §9 п.1). */
export function computeTournamentBlockers(input: {
  status: TournamentStatus;
  aliveCount: number;
  rounds: ReadonlyArray<{ status: RoundStatus }>;
}): Array<{ code: 'NO_ROUNDS' | 'NO_OPEN_ROUNDS' }> {
  const out: Array<{ code: 'NO_ROUNDS' | 'NO_OPEN_ROUNDS' }> = [];
  if ((input.status === 'OPEN' || input.status === 'RUNNING') && input.rounds.length === 0)
    out.push({ code: 'NO_ROUNDS' });
  if (
    input.status === 'RUNNING' &&
    input.aliveCount >= 2 &&
    !input.rounds.some((r) => r.status === 'PENDING' || r.status === 'LOCKED')
  )
    out.push({ code: 'NO_OPEN_ROUNDS' });
  return out;
}

/** Ручной `RUNNING → FINISHED` разрешён: статус RUNNING и нет раунда LOCKED без паузы. */
export function computeCanFinish(
  status: TournamentStatus,
  rounds: ReadonlyArray<{ status: RoundStatus; needsAdminDecision: boolean }>,
): boolean {
  return (
    status === 'RUNNING' && !rounds.some((r) => r.status === 'LOCKED' && !r.needsAdminDecision)
  );
}

// ---------- Готовность к публикации (мастер турнира) ----------
export interface ReadinessMatch {
  id: string;
  sport: Sport;
  status: MatchStatus;
  startsAt: Date;
}
export interface ReadinessRound {
  id: string;
  index: number;
  lockAt: Date;
  needsAdminDecision: boolean;
  matches: ReadinessMatch[];
}
export interface ReadinessInput {
  sport: Sport;
  prizePool: { isZero(): boolean } | number | string;
  endAt: Date;
  rounds: ReadinessRound[];
}
export interface ReadinessIssue<C extends string> {
  code: C;
  roundId: string | null;
  matchId: string | null;
}

function prizeIsZero(p: ReadinessInput['prizePool']): boolean {
  if (typeof p === 'object') return p.isZero();
  return Number(p) === 0;
}

/**
 * Проверка готовности DRAFT-турнира (API_CONTRACT §6, таблица «Готовность»). Порядок: блокеры турнира,
 * затем раунды по `index` ↑ и матчи по `startsAt` ↑ (`id` ↑); предупреждения — в порядке таблицы.
 */
export function computeReadiness(input: ReadinessInput, now: Date) {
  const blockers: ReadinessIssue<
    | 'NO_ROUNDS'
    | 'ROUND_NO_MATCHES'
    | 'ROUND_LOCK_IN_PAST'
    | 'ROUND_LOCK_AFTER_KICKOFF'
    | 'ROUND_MATCH_NOT_PREDICTABLE'
    | 'ROUND_SPORT_MISMATCH'
    | 'ROUND_ON_HOLD'
  >[] = [];
  const warnings: ReadinessIssue<
    'PRIZE_POOL_ZERO' | 'END_BEFORE_LAST_MATCH' | 'ROUND_ORDER' | 'FIRST_LOCK_SOON'
  >[] = [];
  const t = now.getTime();
  const rounds = [...input.rounds].sort((a, b) => a.index - b.index);
  if (rounds.length === 0) blockers.push({ code: 'NO_ROUNDS', roundId: null, matchId: null });
  const byStart = (a: ReadinessMatch, b: ReadinessMatch) =>
    a.startsAt.getTime() - b.startsAt.getTime() || a.id.localeCompare(b.id);

  for (const r of rounds) {
    const matches = [...r.matches].sort(byStart);
    if (matches.length === 0)
      blockers.push({ code: 'ROUND_NO_MATCHES', roundId: r.id, matchId: null });
    if (r.lockAt.getTime() <= t)
      blockers.push({ code: 'ROUND_LOCK_IN_PAST', roundId: r.id, matchId: null });
    if (r.needsAdminDecision)
      blockers.push({ code: 'ROUND_ON_HOLD', roundId: r.id, matchId: null });
    for (const m of matches) {
      if (m.status !== 'CANCELLED' && r.lockAt.getTime() > m.startsAt.getTime())
        blockers.push({ code: 'ROUND_LOCK_AFTER_KICKOFF', roundId: r.id, matchId: m.id });
    }
    for (const m of matches) {
      if (
        m.status === 'CANCELLED' ||
        m.status === 'LIVE' ||
        m.status === 'FINISHED' ||
        m.startsAt.getTime() <= t
      )
        blockers.push({ code: 'ROUND_MATCH_NOT_PREDICTABLE', roundId: r.id, matchId: m.id });
    }
    for (const m of matches) {
      if (m.sport !== input.sport)
        blockers.push({ code: 'ROUND_SPORT_MISMATCH', roundId: r.id, matchId: m.id });
    }
  }

  if (prizeIsZero(input.prizePool))
    warnings.push({ code: 'PRIZE_POOL_ZERO', roundId: null, matchId: null });
  const live = rounds.flatMap((r) => r.matches).filter((m) => m.status !== 'CANCELLED');
  if (live.length > 0) {
    const last = [...live].sort(
      (a, b) => b.startsAt.getTime() - a.startsAt.getTime() || a.id.localeCompare(b.id),
    )[0]!;
    if (input.endAt.getTime() < last.startsAt.getTime())
      warnings.push({ code: 'END_BEFORE_LAST_MATCH', roundId: null, matchId: last.id });
  }
  for (let i = 1; i < rounds.length; i++) {
    if (rounds[i]!.lockAt.getTime() <= rounds[i - 1]!.lockAt.getTime())
      warnings.push({ code: 'ROUND_ORDER', roundId: rounds[i]!.id, matchId: null });
  }
  if (rounds.length > 0) {
    const minLock = Math.min(...rounds.map((r) => r.lockAt.getTime()));
    const left = minLock - t;
    if (left > 0 && left < READINESS_FIRST_LOCK_MIN_MINUTES * 60_000)
      warnings.push({ code: 'FIRST_LOCK_SOON', roundId: null, matchId: null });
  }
  return { blockers, warnings };
}

/** Фактическая задержка `LOCK_PENDING` дольше порога — подсказка «проверить воркер» (UI). */
export function isLockPendingStale(lockAt: Date, now: Date): boolean {
  return now.getTime() - lockAt.getTime() > LOCK_PENDING_WARN_MINUTES * 60_000;
}
