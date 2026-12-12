import type { Competition } from '@kiskis/db';
import {
  DEFAULT_COMPETITIONS,
  competitionImportWindow,
  isCompetitionImportStale,
  type Clock,
  type CompetitionSyncError,
  type Sport,
  type SyncTriggerName,
} from '@kiskis/shared';
import { EngineError } from './errors';
import { ProviderError, type SportsProvider } from './providers/types';
import { QuotaExhaustedError, type QuotaPriority } from './quota';
import { syncFixtures, type SyncResult } from './sync';
import type { Db } from './tx';

const SPORTS: readonly Sport[] = ['FOOTBALL', 'BASKETBALL'];

/** Имена провайдера активной реализации (`api-sports:football`, `api-sports:basketball` или `fake`). */
export function activeProviderNames(provider: SportsProvider): string[] {
  return [...new Set(SPORTS.map((s) => provider.providerName(s)))];
}

/**
 * Набор соревнований по умолчанию (SPEC §10.2): идемпотентный create-only upsert по `(provider, externalId)`.
 * Существующие строки (в т.ч. с `isTracked = false`) не меняются; запросов к провайдеру нет.
 * Возвращает число созданных строк.
 */
export async function bootstrapDefaultCompetitions(
  db: Db,
  provider: SportsProvider,
): Promise<number> {
  const isFake = provider.providerName('FOOTBALL') === 'fake';
  const list = DEFAULT_COMPETITIONS[isFake ? 'fake' : 'api-sports'];
  const res = await db.competition.createMany({
    data: list.map((c) => ({
      provider: provider.providerName(c.sport),
      externalId: c.externalId,
      sport: c.sport,
      type: c.type,
      name: c.name,
      country: c.country,
      isTracked: true,
      currentSeason: null,
    })),
    skipDuplicates: true,
  });
  return res.count;
}

const errorCodeOf = (e: unknown): CompetitionSyncError | null =>
  e instanceof QuotaExhaustedError
    ? 'PROVIDER_QUOTA_EXHAUSTED'
    : e instanceof ProviderError
      ? 'PROVIDER_ERROR'
      : null;

type CompetitionRef = Pick<
  Competition,
  'id' | 'provider' | 'externalId' | 'sport' | 'currentSeason'
>;

/**
 * Импорт матчей соревнования за `currentSeason` в окне `[now − 7 д, now + 30 д]` — единый код воркера
 * (ежедневный импорт, sync-now) и админского «Синхронизировать сейчас». Все фикстуры запрашиваются до любой записи
 * матчей. `currentSeason = null` → сначала запрашивается у провайдера и сохраняется (нет — 422
 * `COMPETITION_SEASON_UNKNOWN`). Успех: `lastSyncedAt = now`, `lastSyncError = null`; 502/429: матчи не меняются,
 * `lastSyncError` = код ошибки (служебное поле), ошибка пробрасывается.
 */
export async function syncCompetition(
  db: Db,
  provider: SportsProvider,
  clock: Clock,
  comp: CompetitionRef,
  opts: { trigger: SyncTriggerName; priority?: QuotaPriority },
): Promise<SyncResult> {
  const callOpts = { priority: opts.priority ?? ('normal' as const) };
  const sport = comp.sport as Sport;
  let fixtures;
  let season = comp.currentSeason;
  try {
    if (!season) {
      const remote = await provider.getCompetition(sport, comp.externalId, callOpts);
      season = remote?.currentSeason ?? null;
      if (!season)
        throw new EngineError(
          'COMPETITION_SEASON_UNKNOWN',
          'Provider did not report the current season',
        );
      await db.competition.update({ where: { id: comp.id }, data: { currentSeason: season } });
    }
    const { from, to } = competitionImportWindow(clock.now());
    fixtures = await provider.fetchCompetitionFixtures(
      { sport, competitionExternalId: comp.externalId, season, from, to },
      callOpts,
    );
  } catch (e) {
    const code = errorCodeOf(e);
    if (code)
      await db.competition.update({ where: { id: comp.id }, data: { lastSyncError: code } });
    throw e;
  }
  const res = await syncFixtures(
    db,
    fixtures.filter((f) => f.provider === comp.provider),
    { create: true, trigger: opts.trigger, clock },
  );
  await db.competition.update({
    where: { id: comp.id },
    data: { lastSyncedAt: clock.now(), lastSyncError: null },
  });
  return res;
}

export interface CompetitionImportItem {
  id: string;
  created: number;
  updated: number;
  skippedOverridden: number;
  skippedLocked: number;
  error: CompetitionSyncError | null;
}

async function trackedCompetitions(db: Db, provider: SportsProvider) {
  return db.competition.findMany({
    where: { isTracked: true, provider: { in: activeProviderNames(provider) } },
    orderBy: [{ lastSyncedAt: { sort: 'asc', nulls: 'first' } }, { id: 'asc' }],
  });
}

/**
 * Ежедневный импорт tracked-соревнований (SPEC §10.3, API_CONTRACT §8). Порядок: `lastSyncedAt` ↑, `null` первыми
 * (при нехватке квоты соревнования чередуются). Сбой провайдера — `PROVIDER_ERROR`, переход к следующему;
 * квота исчерпана — обработка прекращается, необработанным `PROVIDER_QUOTA_EXHAUSTED`. Админ-журнал не пишет.
 */
export async function runCompetitionsImport(
  db: Db,
  provider: SportsProvider,
  clock: Clock,
  trigger: SyncTriggerName = 'DAILY_IMPORT',
): Promise<CompetitionImportItem[]> {
  const comps = await trackedCompetitions(db, provider);
  const out: CompetitionImportItem[] = [];
  for (let i = 0; i < comps.length; i++) {
    const c = comps[i]!;
    try {
      const r = await syncCompetition(db, provider, clock, c, { trigger });
      out.push({
        id: c.id,
        created: r.created,
        updated: r.updated,
        skippedOverridden: r.skippedOverridden,
        skippedLocked: r.skippedLocked,
        error: null,
      });
    } catch (e) {
      let error = errorCodeOf(e);
      if (!error && e instanceof EngineError && e.code === 'COMPETITION_SEASON_UNKNOWN') {
        // Нет сезона у провайдера: для ежедневного импорта это такой же сбой провайдера.
        error = 'PROVIDER_ERROR';
        await db.competition.update({ where: { id: c.id }, data: { lastSyncError: error } });
      }
      if (!error) throw e;
      out.push({ id: c.id, created: 0, updated: 0, skippedOverridden: 0, skippedLocked: 0, error });
      if (error === 'PROVIDER_QUOTA_EXHAUSTED') {
        const rest = comps.slice(i + 1);
        if (rest.length)
          await db.competition.updateMany({
            where: { id: { in: rest.map((r) => r.id) } },
            data: { lastSyncError: 'PROVIDER_QUOTA_EXHAUSTED' },
          });
        for (const r of rest)
          out.push({
            id: r.id,
            created: 0,
            updated: 0,
            skippedOverridden: 0,
            skippedLocked: 0,
            error: 'PROVIDER_QUOTA_EXHAUSTED',
          });
        break;
      }
    }
  }
  return out;
}

/**
 * Догоняющий запуск (API_CONTRACT §8): есть tracked-соревнование активного провайдера с `lastSyncedAt = null`
 * или старше 24 ч по `Clock` — итерацию нужно поставить в очередь сразу при старте воркера.
 */
export async function needsCompetitionsCatchUp(
  db: Db,
  provider: SportsProvider,
  clock: Clock,
): Promise<boolean> {
  const now = clock.now();
  const rows = await db.competition.findMany({
    where: { isTracked: true, provider: { in: activeProviderNames(provider) } },
    select: { lastSyncedAt: true },
  });
  return rows.some((r) => isCompetitionImportStale(r.lastSyncedAt, now));
}
