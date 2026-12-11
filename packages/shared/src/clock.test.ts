import { describe, expect, it } from 'vitest';
import { OffsetClock, SystemClock, createClock, type OffsetStore } from './clock';

function memStore(): OffsetStore & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    get: async (k) => data.get(k) ?? null,
    set: async (k, v) => void data.set(k, v),
    del: async (k) => void data.delete(k),
  };
}
const fixed = (t: number) => ({ now: () => new Date(t) });

describe('SystemClock', () => {
  it('returns current time', () => {
    const d = new SystemClock().now().getTime();
    expect(Math.abs(d - Date.now())).toBeLessThan(1000);
  });
});

describe('OffsetClock', () => {
  it.each(['development', 'production'] as const)('is disabled for %s', (env) => {
    expect(() => new OffsetClock(env, memStore())).toThrow();
  });

  it('applies offset from store after refresh', async () => {
    const s = memStore();
    s.data.set('clock:offset-ms', '3600000');
    const c = new OffsetClock('staging', s, fixed(1000));
    expect(c.now().getTime()).toBe(1000);
    await c.refresh();
    expect(c.now().getTime()).toBe(3601000);
  });

  it('advance accumulates and reset clears', async () => {
    const s = memStore();
    const c = new OffsetClock('preview', s, fixed(0));
    await c.advance(500);
    await c.advance(500);
    expect(c.now().getTime()).toBe(1000);
    expect(s.data.get('clock:offset-ms')).toBe('1000');
    await c.reset();
    expect(c.now().getTime()).toBe(0);
    expect(s.data.size).toBe(0);
  });

  it('ignores garbage offset', async () => {
    const s = memStore();
    s.data.set('clock:offset-ms', 'abc');
    const c = new OffsetClock('staging', s, fixed(7));
    expect(await c.refresh()).toBe(0);
  });
});

describe('createClock', () => {
  it('picks implementation by env', () => {
    expect(createClock('production', memStore())).toBeInstanceOf(SystemClock);
    expect(createClock('staging', memStore())).toBeInstanceOf(OffsetClock);
  });
});
