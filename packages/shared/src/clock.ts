import type { AppEnv } from './config';
import { isSimulatorEnabled } from './config';

/** Единственный допустимый источник времени в доменной логике. */
export interface Clock {
  now(): Date;
}

export class SystemClock implements Clock {
  now(): Date {
    return new Date();
  }
}

/** Минимальный интерфейс Redis, нужный OffsetClock (совместим с ioredis). */
export interface OffsetStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<unknown>;
  del(key: string): Promise<unknown>;
}

export const CLOCK_OFFSET_KEY = 'clock:offset-ms';

/**
 * Часы со смещением для симулятора. Смещение (мс) хранится в Redis.
 * Создаётся только при APP_ENV=staging|preview.
 */
export class OffsetClock implements Clock {
  private offsetMs = 0;

  constructor(
    appEnv: AppEnv,
    private readonly store: OffsetStore,
    private readonly base: Clock = new SystemClock(),
    private readonly key: string = CLOCK_OFFSET_KEY,
  ) {
    if (!isSimulatorEnabled(appEnv)) {
      throw new Error(`OffsetClock is disabled for APP_ENV=${appEnv}`);
    }
  }

  /** Подтянуть смещение из Redis; вызывать перед now() в тиках/запросах. */
  async refresh(): Promise<number> {
    const raw = await this.store.get(this.key);
    const n = raw === null ? 0 : Number(raw);
    this.offsetMs = Number.isFinite(n) ? n : 0;
    return this.offsetMs;
  }

  async setOffset(ms: number): Promise<void> {
    if (!Number.isFinite(ms)) throw new Error('offset must be finite');
    await this.store.set(this.key, String(Math.trunc(ms)));
    this.offsetMs = Math.trunc(ms);
  }

  async advance(ms: number): Promise<void> {
    await this.refresh();
    await this.setOffset(this.offsetMs + ms);
  }

  async reset(): Promise<void> {
    await this.store.del(this.key);
    this.offsetMs = 0;
  }

  now(): Date {
    return new Date(this.base.now().getTime() + this.offsetMs);
  }
}

/** Фабрика: SystemClock в development/production, OffsetClock на staging|preview. */
export function createClock(appEnv: AppEnv, store: OffsetStore): Clock {
  return isSimulatorEnabled(appEnv) ? new OffsetClock(appEnv, store) : new SystemClock();
}
