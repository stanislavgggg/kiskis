import { beforeEach, describe, expect, it } from 'vitest';
import { cached, clearPublicCache } from './public-cache';

const clockAt = (t: { v: number }) => ({ now: () => new Date(t.v) });

describe('public cache', () => {
  beforeEach(() => clearPublicCache());

  it('отдаёт запись из кеша в пределах TTL', async () => {
    const t = { v: 1_000_000 };
    let n = 0;
    const get = () => cached(clockAt(t), 'k', 15, async () => ++n);
    expect(await get()).toBe(1);
    t.v += 5_000;
    expect(await get()).toBe(1);
  });

  it('сдвиг Clock вперёд или назад больше TTL — пересчёт', async () => {
    const t = { v: 1_000_000 };
    let n = 0;
    const get = () => cached(clockAt(t), 'k', 15, async () => ++n);
    await get();
    t.v += 16_000;
    expect(await get()).toBe(2);
    t.v -= 3_600_000;
    expect(await get()).toBe(3);
  });

  it('isUsable=false — пересчёт (закрытый lockAt)', async () => {
    const t = { v: 1_000_000 };
    let n = 0;
    const get = () =>
      cached(
        clockAt(t),
        'k',
        15,
        async () => ++n,
        (_v, now) => now.getTime() < 1_002_000,
      );
    await get();
    t.v += 3_000;
    expect(await get()).toBe(2);
  });

  it('ключи независимы, параллельные запросы делят расчёт', async () => {
    const t = { v: 1 };
    let n = 0;
    const slow = () => cached(clockAt(t), 'a', 15, async () => (await Promise.resolve(), ++n));
    const [x, y] = await Promise.all([slow(), slow()]);
    expect(x).toBe(y);
    expect(n).toBe(1);
    expect(await cached(clockAt(t), 'b', 15, async () => 'other')).toBe('other');
  });
});
