import { describe, expect, it } from 'vitest';
import { safeCallbackPath } from '@/lib/safe-callback';
import { signInHref } from './admin-gate';

describe('signInHref', () => {
  it('передаёт путь админки в callbackUrl', () => {
    expect(signInHref('/admin', '')).toBe('/signin?callbackUrl=%2Fadmin');
  });
  it('сохраняет вложенный путь и query; safeCallbackPath их принимает', () => {
    const href = signInHref('/admin/tournaments/123', 'tab=rounds');
    const cb = new URL(href, 'http://x').searchParams.get('callbackUrl');
    expect(cb).toBe('/admin/tournaments/123?tab=rounds');
    expect(safeCallbackPath(cb)).toBe(cb);
  });
});
