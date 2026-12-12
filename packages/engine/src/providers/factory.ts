import { isSimulatorEnabled, type AppEnv } from '@kiskis/shared';
import { ApiSportsProvider } from './apiSports';
import type { QuotaGate } from '../quota';
import { FakeSportsProvider, type FakeProviderStore } from './fake';
import type { SportsProvider } from './types';

/**
 * staging|preview → FakeSportsProvider (реальный API-Sports не вызывается);
 * иначе → ApiSportsProvider. Без ключа в production/development провайдера нет (`null`, синк отключён).
 */
export function createSportsProvider(opts: {
  appEnv: AppEnv;
  apiKey?: string;
  store: FakeProviderStore;
  fetch?: typeof fetch;
  /** Счётчик квоты провайдера (GGG-117); без него запросы не считаются. */
  quota?: QuotaGate;
}): SportsProvider | null {
  if (isSimulatorEnabled(opts.appEnv))
    return new FakeSportsProvider(opts.appEnv, opts.store, undefined, opts.quota);
  if (!opts.apiKey) return null;
  return new ApiSportsProvider({ apiKey: opts.apiKey, fetch: opts.fetch, quota: opts.quota });
}
