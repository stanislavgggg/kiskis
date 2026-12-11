import { describe, expect, it } from 'vitest';
import { telegramHash, verifyTelegramLogin } from './telegram';

const TOKEN = '123456:TEST_TOKEN';
const at = (sec: number) => ({ now: () => new Date(sec * 1000) });
function signed(over: Record<string, unknown> = {}) {
  const base: Record<string, unknown> = {
    id: 42,
    first_name: 'A',
    username: 'a_b',
    auth_date: 1_000_000,
    ...over,
  };
  return { ...base, hash: telegramHash(base, TOKEN) };
}

describe('verifyTelegramLogin', () => {
  it('игнорирует служебные поля Auth.js (csrfToken, callbackUrl) при проверке подписи', () => {
    const r = verifyTelegramLogin(
      { ...signed(), csrfToken: 'abc', callbackUrl: 'http://localhost/x' },
      TOKEN,
      at(1_000_100),
    );
    expect(r.ok).toBe(true);
  });

  it('accepts valid signature', () => {
    const r = verifyTelegramLogin(signed(), TOKEN, at(1_000_100));
    expect(r.ok && r.data.id).toBe('42');
  });
  it('rejects tampered data', () => {
    const d = { ...signed(), id: 43 };
    expect(verifyTelegramLogin(d, TOKEN, at(1_000_100))).toEqual({
      ok: false,
      reason: 'bad_signature',
    });
  });
  it('rejects wrong bot token', () => {
    expect(verifyTelegramLogin(signed(), 'other', at(1_000_100))).toEqual({
      ok: false,
      reason: 'bad_signature',
    });
  });
  it('rejects malformed hash / missing fields', () => {
    expect(verifyTelegramLogin({ id: 1 }, TOKEN, at(0)).ok).toBe(false);
    expect(verifyTelegramLogin({ ...signed(), hash: 'zz' }, TOKEN, at(1_000_100))).toEqual({
      ok: false,
      reason: 'malformed',
    });
  });
  it('auth_date: exactly 86400s ok, 86401s expired (Clock)', () => {
    expect(verifyTelegramLogin(signed(), TOKEN, at(1_000_000 + 86400)).ok).toBe(true);
    expect(verifyTelegramLogin(signed(), TOKEN, at(1_000_000 + 86401))).toEqual({
      ok: false,
      reason: 'expired',
    });
  });
});
