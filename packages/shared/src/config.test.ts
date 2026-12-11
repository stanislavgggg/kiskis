import { describe, expect, it } from 'vitest';
import { isSimulatorEnabled, loadConfig } from './config';

const ok = { APP_ENV: 'staging', DATABASE_URL: 'postgresql://x', REDIS_URL: 'redis://x' };

describe('loadConfig', () => {
  it('parses valid env', () => {
    expect(loadConfig(ok).APP_ENV).toBe('staging');
  });
  it('rejects invalid APP_ENV', () => {
    expect(() => loadConfig({ ...ok, APP_ENV: 'qa' })).toThrow(/APP_ENV/);
  });
  it('rejects missing vars', () => {
    expect(() => loadConfig({ APP_ENV: 'development' })).toThrow(/DATABASE_URL/);
  });
});

describe('isSimulatorEnabled', () => {
  it('only staging|preview', () => {
    expect(isSimulatorEnabled('staging')).toBe(true);
    expect(isSimulatorEnabled('preview')).toBe(true);
    expect(isSimulatorEnabled('production')).toBe(false);
    expect(isSimulatorEnabled('development')).toBe(false);
  });
});
