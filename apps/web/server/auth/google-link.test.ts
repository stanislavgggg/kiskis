import { describe, expect, it } from 'vitest';
import { isSignInAllowed } from './google-link';

describe('isSignInAllowed (привязка Google по email)', () => {
  const google = { provider: 'google' };
  it('Google + email_verified=true — разрешён (привязка к существующему ADMIN)', () => {
    expect(isSignInAllowed({ account: google, profile: { email_verified: true } })).toBe(true);
  });
  it('Google + email_verified=false — отказ', () => {
    expect(isSignInAllowed({ account: google, profile: { email_verified: false } })).toBe(false);
  });
  it('Google без email_verified или со строкой "true" — отказ', () => {
    expect(isSignInAllowed({ account: google, profile: {} })).toBe(false);
    expect(isSignInAllowed({ account: google, profile: { email_verified: 'true' } })).toBe(false);
    expect(isSignInAllowed({ account: google, profile: null })).toBe(false);
  });
  it('Telegram/Credentials/email не затронуты', () => {
    expect(isSignInAllowed({ account: { provider: 'telegram' }, profile: undefined })).toBe(true);
    expect(isSignInAllowed({ account: { provider: 'nodemailer' } })).toBe(true);
    expect(isSignInAllowed({ account: null })).toBe(true);
  });
});
