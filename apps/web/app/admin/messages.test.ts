import { describe, expect, it } from 'vitest';
import { ERROR_CODES } from '@kiskis/shared';
import messages from '../../messages/en.json';

describe('admin i18n', () => {
  it('каждый error.code контракта имеет понятный текст', () => {
    const codes = messages.errors.codes as Record<string, string>;
    for (const code of Object.values(ERROR_CODES)) {
      expect(codes[code], code).toBeTruthy();
      expect(codes[code], code).not.toBe(code);
    }
    expect(codes.PROVIDER_ERROR).toBeTruthy();
  });

  it('есть тексты для всех статусов, которые рисует StatusPill', () => {
    const s = messages.status as Record<string, string>;
    for (const k of [
      'draft',
      'open',
      'running',
      'finished',
      'pending',
      'locked',
      'settled',
      'scheduled',
      'live',
      'cancelled',
      'paid',
      'banned',
      'multi',
    ]) {
      expect(s[k], k).toBeTruthy();
    }
  });
});
