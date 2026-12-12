import { describe, expect, it } from 'vitest';
import { patchMeBodySchema, putPredictionsBodySchema } from './player';
import { adminMatchOverrideSchema, logoUrlSchema } from './admin';
import { AUDIT_META_SCHEMAS, ADMIN_ACTIONS } from '../auditMeta';

describe('patchMeBodySchema', () => {
  it('requires at least one field, validates nick and wallet', () => {
    expect(patchMeBodySchema.safeParse({}).success).toBe(false);
    expect(patchMeBodySchema.safeParse({ displayName: null }).success).toBe(true);
    expect(patchMeBodySchema.safeParse({ displayName: 'ab' }).success).toBe(false);
    expect(patchMeBodySchema.safeParse({ displayName: 'a'.repeat(25) }).success).toBe(false);
    expect(patchMeBodySchema.safeParse({ displayName: 'bad name' }).success).toBe(false);
    expect(patchMeBodySchema.safeParse({ displayName: 'Neo_01' }).success).toBe(true);
    expect(patchMeBodySchema.safeParse({ walletAddress: '0x' + 'a'.repeat(40) }).success).toBe(
      true,
    );
    expect(patchMeBodySchema.safeParse({ walletAddress: 'T' + 'a'.repeat(33) }).success).toBe(true);
    expect(patchMeBodySchema.safeParse({ walletAddress: 'nope' }).success).toBe(false);
  });
});

describe('putPredictionsBodySchema', () => {
  it('rejects empty, duplicates, bad skillScore', () => {
    expect(putPredictionsBodySchema.safeParse({ predictions: [] }).success).toBe(false);
    expect(
      putPredictionsBodySchema.safeParse({
        predictions: [
          { matchId: 'a', pick: 'HOME' },
          { matchId: 'a', pick: 'AWAY' },
        ],
      }).success,
    ).toBe(false);
    expect(
      putPredictionsBodySchema.safeParse({
        predictions: [{ matchId: 'a', pick: 'HOME', skillScore: '1000-0' }],
      }).success,
    ).toBe(false);
    expect(
      putPredictionsBodySchema.safeParse({
        predictions: [{ matchId: 'a', pick: 'DRAW', skillScore: '1-1' }],
      }).success,
    ).toBe(true);
  });
});

describe('adminMatchOverrideSchema', () => {
  it('FINISHED requires winner; winner requires FINISHED; score must match', () => {
    expect(adminMatchOverrideSchema.safeParse({ status: 'FINISHED' }).success).toBe(false);
    expect(adminMatchOverrideSchema.safeParse({ winner: 'HOME' }).success).toBe(false);
    expect(
      adminMatchOverrideSchema.safeParse({
        status: 'FINISHED',
        winner: 'HOME',
        homeScore: 0,
        awayScore: 1,
      }).success,
    ).toBe(false);
    expect(
      adminMatchOverrideSchema.safeParse({
        status: 'FINISHED',
        winner: 'HOME',
        homeScore: 2,
        awayScore: 1,
      }).success,
    ).toBe(true);
  });
});

describe('audit meta', () => {
  it('has schema for each AdminAction of prisma enum', () => {
    expect(ADMIN_ACTIONS).toHaveLength(25);
    for (const a of [
      'COMPETITION_TRACK',
      'COMPETITION_UNTRACK',
      'COMPETITION_UPDATE',
      'COMPETITION_SYNC',
      'MATCH_RESCHEDULE',
      'MATCH_RESYNC',
    ])
      expect(ADMIN_ACTIONS).toContain(a);
  });
  it('rejects PII keys at any depth', () => {
    for (const a of ADMIN_ACTIONS) {
      expect(AUDIT_META_SCHEMAS[a].safeParse({ email: 'x' }).success).toBe(false);
      expect(AUDIT_META_SCHEMAS[a].safeParse({ nested: { walletAddress: 'x' } }).success).toBe(
        false,
      );
    }
  });
  it('validates required keys', () => {
    expect(
      AUDIT_META_SCHEMAS.USER_BAN.safeParse({ eliminatedEntryIds: ['a'], deletedPayoutIds: [] })
        .success,
    ).toBe(true);
    expect(AUDIT_META_SCHEMAS.USER_BAN.safeParse({}).success).toBe(false);
  });
});

describe('logoUrlSchema', () => {
  it.each([
    'https://cdn.example.com/a.png',
    'http://localhost:3000/a.png',
    `/api/uploads/logos/${'a'.repeat(32)}.png`,
  ])('принимает %s', (v) => expect(logoUrlSchema.safeParse(v).success).toBe(true));
  it.each([
    'javascript:alert(1)',
    'data:image/svg+xml;base64,AAAA',
    '//evil.example/a.png',
    '/etc/passwd',
    '/api/uploads/logos/../../x',
    'ftp://x/a.png',
    '',
  ])('отклоняет %j', (v) => expect(logoUrlSchema.safeParse(v).success).toBe(false));
});
