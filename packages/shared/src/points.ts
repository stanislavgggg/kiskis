import { z } from 'zod';
import { moneyString } from './schemas/common';

/**
 * GGG-165 (Phase 2, GGG-51; SPEC §12): экономика очков — журнал, правила начисления, сезоны, призы сезона.
 * Всё здесь — типизированный конфиг + чистые функции (AGENTS.md §8 п.1, §9 п.2). Не БД, не JSON в админке.
 * Очки — внутренняя игровая единица: их нельзя купить, продать или обменять на деньги (AGENTS.md §10).
 */

// ---- Причины и источники (= enum PointReason / PointSourceType в prisma/schema.prisma) ----
export const POINT_REASONS = [
  'ROUND_SURVIVED',
  'EXACT_SKILL_SCORE',
  'TOURNAMENT_WIN',
  'ADMIN_ADJUSTMENT',
] as const;
export const pointReasonSchema = z.enum(POINT_REASONS);
export type PointReason = z.infer<typeof pointReasonSchema>;

export const POINT_SOURCE_TYPES = ['ROUND', 'TOURNAMENT', 'ADMIN'] as const;
export const pointSourceTypeSchema = z.enum(POINT_SOURCE_TYPES);
export type PointSourceType = z.infer<typeof pointSourceTypeSchema>;

/** Причины, которые начисляет система (не админ). */
export type SystemPointReason = Exclude<PointReason, 'ADMIN_ADJUSTMENT'>;

// ---- Правила начисления (SPEC §12.2) ----
const pointsAmount = z.number().int().min(0).max(100_000);
export const pointsRulesSchema = z
  .object({
    /** За каждый пройденный рассчитанный раунд (участие угадало все не отменённые матчи раунда). */
    ROUND_SURVIVED: pointsAmount,
    /** За каждый точный `skillScore` на учитываемом завершённом матче рассчитанного раунда. */
    EXACT_SKILL_SCORE: pointsAmount,
    /** За участие, ставшее `WINNER` (в т.ч. при делёже приза). */
    TOURNAMENT_WIN: pointsAmount,
  })
  .strict();
export type PointsRules = z.infer<typeof pointsRulesSchema>;
/** Значения меняются только PR в этот файл (Zod-валидация при загрузке модуля = при старте web/worker). */
export const POINTS_RULES: PointsRules = pointsRulesSchema.parse({
  ROUND_SURVIVED: 10,
  EXACT_SKILL_SCORE: 5,
  TOURNAMENT_WIN: 100,
});

/** Ручная корректировка админом: |amount| в пределах, amount ≠ 0 (API_CONTRACT §6 «Очки»). */
export const ADMIN_ADJUST_MAX_ABS = 100_000;

// ---- Ключи идемпотентности (SPEC §12.1) ----
/** Слот начисления: одна «ячейка» с целевой суммой. */
export function awardKey(reason: SystemPointReason, sourceId: string, subjectId: string): string {
  return `${reason}:${sourceId}:${subjectId}`;
}
/** Слот ручной корректировки: requestId (uuid клиента) — повтор запроса не создаёт вторую запись. */
export function adminAwardKey(userId: string, requestId: string): string {
  return `ADMIN_ADJUSTMENT:${userId}:${requestId}`;
}
/** Ключ записи: `<awardKey>#<n>`, n ≥ 1 — номер записи в слоте (1 — начисление, дальше — корректировки). */
export function ledgerIdempotencyKey(key: string, n: number): string {
  if (!Number.isInteger(n) || n < 1) throw new Error('n must be an integer ≥ 1');
  return `${key}#${n}`;
}

/** Цель слота: сколько очков слот должен давать в сумме сейчас (0 — начисление должно быть снято). */
export interface AwardTarget {
  awardKey: string;
  userId: string;
  reason: SystemPointReason;
  sourceType: Exclude<PointSourceType, 'ADMIN'>;
  sourceId: string;
  subjectId: string;
  target: number;
}

/** Уже записанная строка журнала (минимум для сверки). */
export interface ExistingLedgerRow {
  awardKey: string;
  userId: string;
  reason: PointReason;
  sourceType: PointSourceType;
  sourceId: string;
  subjectId: string | null;
  amount: number;
}

export interface LedgerInsert {
  userId: string;
  amount: number;
  reason: SystemPointReason;
  sourceType: Exclude<PointSourceType, 'ADMIN'>;
  sourceId: string;
  subjectId: string;
  awardKey: string;
  idempotencyKey: string;
}

/**
 * Сверка журнала с целями (SPEC §12.1): для каждого слота из `targets` и каждого слота, уже имеющего записи
 * в `existing` (в пределах того же источника), добавляется запись `target − net`, если она ≠ 0.
 * Слот, которого нет в `targets`, но есть в `existing`, получает цель 0 (сторно при пересчёте).
 * Повторный вызов с тем же состоянием ничего не добавляет — это и есть идемпотентность начислений.
 * Порядок результата детерминирован (`awardKey` ↑).
 */
export function planLedgerDeltas(
  targets: readonly AwardTarget[],
  existing: readonly ExistingLedgerRow[],
): LedgerInsert[] {
  const slots = new Map<
    string,
    { net: number; count: number; target: number; meta: Omit<AwardTarget, 'target'> | null }
  >();
  for (const r of existing) {
    if (r.reason === 'ADMIN_ADJUSTMENT' || r.sourceType === 'ADMIN' || r.subjectId === null)
      continue;
    const s = slots.get(r.awardKey) ?? {
      net: 0,
      count: 0,
      target: 0,
      meta: {
        awardKey: r.awardKey,
        userId: r.userId,
        reason: r.reason,
        sourceType: r.sourceType,
        sourceId: r.sourceId,
        subjectId: r.subjectId,
      },
    };
    s.net += r.amount;
    s.count += 1;
    slots.set(r.awardKey, s);
  }
  for (const t of targets) {
    if (!Number.isInteger(t.target) || t.target < 0)
      throw new Error('target must be an integer ≥ 0');
    const { target, ...meta } = t;
    const s = slots.get(t.awardKey);
    if (s) {
      s.target = target;
      s.meta = meta;
    } else slots.set(t.awardKey, { net: 0, count: 0, target, meta });
  }
  const out: LedgerInsert[] = [];
  for (const key of [...slots.keys()].sort()) {
    const s = slots.get(key)!;
    const delta = s.target - s.net;
    if (delta === 0 || !s.meta) continue;
    out.push({
      userId: s.meta.userId,
      amount: delta,
      reason: s.meta.reason,
      sourceType: s.meta.sourceType,
      sourceId: s.meta.sourceId,
      subjectId: s.meta.subjectId,
      awardKey: key,
      idempotencyKey: ledgerIdempotencyKey(key, s.count + 1),
    });
  }
  return out;
}

/** Участие, бывшее `ALIVE` перед расчётом раунда (в игре в раунде). */
export interface RoundAwardEntry {
  entryId: string;
  userId: string;
  /** Угадало все не отменённые матчи раунда (правило расчёта, API_CONTRACT §8). */
  survived: boolean;
}
/** Прогноз участия «в игре» на учитываемый (не отменённый, FINISHED) матч раунда. */
export interface RoundAwardPrediction {
  predictionId: string;
  userId: string;
  /** `skillScore` совпал с `Match.homeScore`/`awayScore` (isExactSkillScore). */
  exact: boolean;
}

/**
 * Цели начисления по рассчитанному раунду (SPEC §12.2): ROUND_SURVIVED по участиям, EXACT_SKILL_SCORE по прогнозам.
 * Слоты с целью 0 тоже возвращаются — сверка снимет ранее начисленное (пересчёт по override, §9 п.4).
 * Нулевое правило (`POINTS_RULES.X = 0`) даёт цель 0.
 */
export function roundAwardTargets(
  roundId: string,
  entries: readonly RoundAwardEntry[],
  predictions: readonly RoundAwardPrediction[],
  rules: PointsRules = POINTS_RULES,
): AwardTarget[] {
  const out: AwardTarget[] = [];
  for (const e of entries) {
    out.push({
      awardKey: awardKey('ROUND_SURVIVED', roundId, e.entryId),
      userId: e.userId,
      reason: 'ROUND_SURVIVED',
      sourceType: 'ROUND',
      sourceId: roundId,
      subjectId: e.entryId,
      target: e.survived ? rules.ROUND_SURVIVED : 0,
    });
  }
  for (const p of predictions) {
    out.push({
      awardKey: awardKey('EXACT_SKILL_SCORE', roundId, p.predictionId),
      userId: p.userId,
      reason: 'EXACT_SKILL_SCORE',
      sourceType: 'ROUND',
      sourceId: roundId,
      subjectId: p.predictionId,
      target: p.exact ? rules.EXACT_SKILL_SCORE : 0,
    });
  }
  return out;
}

/** Цели TOURNAMENT_WIN: по каждому участию турнира, которое сейчас `WINNER`. */
export function tournamentWinTargets(
  tournamentId: string,
  winners: readonly { entryId: string; userId: string }[],
  rules: PointsRules = POINTS_RULES,
): AwardTarget[] {
  return winners.map((w) => ({
    awardKey: awardKey('TOURNAMENT_WIN', tournamentId, w.entryId),
    userId: w.userId,
    reason: 'TOURNAMENT_WIN',
    sourceType: 'TOURNAMENT',
    sourceId: tournamentId,
    subjectId: w.entryId,
    target: rules.TOURNAMENT_WIN,
  }));
}

/**
 * Ключ advisory-lock «журнал ↔ итоги сезона» (API_CONTRACT §8 «Очки»): писатели журнала берут его shared
 * до чтения Clock.now(), finalize — эксклюзивно. Постоянная int8 для pg_advisory_xact_lock[_shared].
 */
export const LEDGER_SEASON_LOCK_KEY = 1_650_165n;

// ---- Сезоны (SPEC §12.3): календарный месяц UTC по Clock, id "YYYY-MM" ----
export const SEASON_ID_REGEX = /^\d{4}-(0[1-9]|1[0-2])$/;
export const seasonIdSchema = z.string().regex(SEASON_ID_REGEX);
export type SeasonId = z.infer<typeof seasonIdSchema>;

/** Сезон момента времени (UTC). Ровно `YYYY-MM-01T00:00:00.000Z` уже относится к новому месяцу. */
export function seasonIdOf(at: Date): SeasonId {
  const y = at.getUTCFullYear();
  const m = at.getUTCMonth() + 1;
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}`;
}

/** Границы сезона: `[startsAt, endsAt)` — `endsAt` = начало следующего месяца (не входит). */
export function seasonBounds(id: SeasonId): { startsAt: Date; endsAt: Date } {
  if (!SEASON_ID_REGEX.test(id)) throw new Error(`invalid season id: ${id}`);
  const [y, m] = id.split('-').map(Number) as [number, number];
  return { startsAt: new Date(Date.UTC(y, m - 1, 1)), endsAt: new Date(Date.UTC(y, m, 1)) };
}

/** Сдвиг сезона на `delta` месяцев (−1 — предыдущий). */
export function shiftSeasonId(id: SeasonId, delta: number): SeasonId {
  const { startsAt } = seasonBounds(id);
  return seasonIdOf(
    new Date(Date.UTC(startsAt.getUTCFullYear(), startsAt.getUTCMonth() + delta, 1)),
  );
}

export const SEASON_STATUSES = ['ACTIVE', 'ENDED', 'FINALIZED'] as const;
export const seasonStatusSchema = z.enum(SEASON_STATUSES);
export type SeasonStatus = z.infer<typeof seasonStatusSchema>;

/**
 * Статус сезона по `Clock.now()`: `ACTIVE` — текущий месяц; `ENDED` — прошёл, итоги не подведены;
 * `FINALIZED` — есть строка `Season` (итоги подведены админом). Будущий сезон — `null` (его нет: 404).
 */
export function seasonStatus(id: SeasonId, now: Date, finalized: boolean): SeasonStatus | null {
  const current = seasonIdOf(now);
  if (id > current) return null;
  if (id === current) return 'ACTIVE';
  return finalized ? 'FINALIZED' : 'ENDED';
}

/**
 * Список сезонов для истории: от самого раннего сезона с записями журнала (`earliest`, или текущий, если журнала нет)
 * до текущего включительно, новые сверху. Месяцы без записей тоже входят (лидерборд пуст).
 */
export function listSeasonIds(earliest: SeasonId | null, now: Date): SeasonId[] {
  const current = seasonIdOf(now);
  const from = earliest && earliest < current ? earliest : current;
  const out: SeasonId[] = [];
  for (let id = current; id >= from; id = shiftSeasonId(id, -1)) out.push(id);
  return out;
}

// ---- Месячный лидерборд (SPEC §12.3) ----
export interface SeasonStandingInput {
  userId: string;
  /** SUM(amount) записей пользователя с этим seasonId. */
  points: number;
  /** createdAt последней записи пользователя в сезоне — момент, когда набран итоговый счёт. */
  reachedAt: Date;
  isBanned: boolean;
}
export interface SeasonStanding extends SeasonStandingInput {
  rank: number;
}

/**
 * Ранжирование сезона: только `points > 0` и не забаненные; порядок — `points` ↓, затем `reachedAt` ↑
 * (кто раньше набрал итоговый счёт), затем `userId` ↑ (детерминированно). Ранги уникальны 1..N (без делёжа мест).
 */
export function rankSeason(rows: readonly SeasonStandingInput[]): SeasonStanding[] {
  return rows
    .filter((r) => r.points > 0 && !r.isBanned)
    .slice()
    .sort(
      (a, b) =>
        b.points - a.points ||
        a.reachedAt.getTime() - b.reachedAt.getTime() ||
        (a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0),
    )
    .map((r, i) => ({ ...r, rank: i + 1 }));
}

// ---- Призы сезона (SPEC §12.4): только через Payouts Queue, 100% вручную ----
export const seasonPrizesSchema = z
  .array(z.object({ place: z.number().int().min(1), amount: moneyString }).strict())
  .max(50)
  .refine((v) => v.every((p, i) => p.place === i + 1), {
    message: 'places must be 1..N without gaps, ascending',
  });
export type SeasonPrizes = z.infer<typeof seasonPrizesSchema>;
/**
 * Призовые места месячного лидерборда и суммы (актив — PRIZE_ASSET, USDT). Дефолт Architect — вопрос для Owner
 * (SPEC §12 «Вопросы для Owner»); меняется PR в этот файл. Пустой массив — сезон без призов.
 */
export const SEASON_PRIZES: SeasonPrizes = seasonPrizesSchema.parse([
  { place: 1, amount: '50.00' },
  { place: 2, amount: '30.00' },
  { place: 3, amount: '20.00' },
]);

/** Победители сезона: первые N мест ранжирования (N = число призов). Меньше игроков — меньше призов. */
export function seasonPrizeWinners(
  standings: readonly SeasonStanding[],
  prizes: SeasonPrizes = SEASON_PRIZES,
): { place: number; userId: string; points: number; amount: string }[] {
  return prizes
    .map((p) => {
      const s = standings[p.place - 1];
      return s ? { place: p.place, userId: s.userId, points: s.points, amount: p.amount } : null;
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);
}

// ---- Решения, записанные на будущие волны Phase 2 (SPEC §12.7) ----
/** Реферал квалифицирован после стольких прогнозов (= текущий qualifiedAt, SPEC §2.8). */
export const REFERRAL_QUALIFY_PREDICTIONS = 2;
/** PvP-вызовы на внутренние очки: рейк отключён (0%). Сами вызовы — следующая волна. */
export const PVP_RAKE_PERCENT = 0;
