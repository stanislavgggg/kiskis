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
  it('rejects missing APP_ENV (fail-fast)', () => {
    const noEnv = { ...ok, APP_ENV: undefined };
    expect(() => loadConfig(noEnv)).toThrow(/APP_ENV/);
    expect(() => loadConfig({ ...ok, APP_ENV: '' })).toThrow(/APP_ENV/);
  });
  it('rejects APP_ENV typo / wrong case', () => {
    expect(() => loadConfig({ ...ok, APP_ENV: 'Staging' })).toThrow(/APP_ENV/);
    expect(() => loadConfig({ ...ok, APP_ENV: 'prod' })).toThrow(/APP_ENV/);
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

describe('loadStorageEnv', () => {
  it('по умолчанию — локальный том', async () => {
    const { loadStorageEnv } = await import('./config');
    expect(loadStorageEnv({})).toMatchObject({ UPLOADS_DIR: './.uploads', S3_REGION: 'auto' });
    expect(loadStorageEnv({}).S3_BUCKET).toBeUndefined();
  });
  it('S3_BUCKET требует ключи и публичный URL; пустые значения игнорируются', async () => {
    const { loadStorageEnv } = await import('./config');
    expect(() => loadStorageEnv({ S3_BUCKET: 'b' })).toThrow(/S3_ACCESS_KEY_ID/);
    expect(
      loadStorageEnv({
        S3_BUCKET: 'b',
        S3_ACCESS_KEY_ID: 'k',
        S3_SECRET_ACCESS_KEY: 's',
        S3_PUBLIC_BASE_URL: 'https://cdn.example.com',
        S3_ENDPOINT: '',
      }).S3_BUCKET,
    ).toBe('b');
  });
});
