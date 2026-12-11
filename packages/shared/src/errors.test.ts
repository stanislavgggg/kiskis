import { describe, expect, it } from 'vitest';
import {
  ApiError,
  ERROR_CODES,
  ERROR_HTTP_STATUS,
  errorResponse,
  errorResponseSchema,
} from './errors';
import { publicName } from './publicName';
import { isExactSkillScore, isSkillScoreAllowed, parseSkillScore } from './skillScore';
import { isDevToolsEnabled } from './config';
import { prizePerWinner } from './prize';

describe('errors', () => {
  it('every code has an HTTP status', () => {
    for (const c of Object.values(ERROR_CODES))
      expect(ERROR_HTTP_STATUS[c]).toBeGreaterThanOrEqual(400);
  });
  it('errorResponse follows contract format', async () => {
    const r = errorResponse('ROUND_LOCKED', 'closed');
    expect(r.status).toBe(422);
    expect(errorResponseSchema.parse(await r.json())).toEqual({
      error: { code: 'ROUND_LOCKED', message: 'closed' },
    });
  });
  it.each([
    ['MATCH_IN_OTHER_ROUND', 409],
    ['ROUND_INDEX_TAKEN', 409],
    ['PROVIDER_ERROR', 502],
    ['INTERNAL_ERROR', 500],
  ] as const)('%s → %i', (code, status) => {
    expect(ERROR_HTTP_STATUS[code]).toBe(status);
    expect(errorResponse(code).status).toBe(status);
  });
  it('ApiError carries status', () => expect(new ApiError('USER_BANNED').status).toBe(403));
});

describe('publicName', () => {
  it('displayName or Player-<6>', () => {
    expect(publicName({ id: 'abcdefghij', displayName: 'Neo_1' })).toBe('Neo_1');
    expect(publicName({ id: 'abcdefghij', displayName: null })).toBe('Player-abcdef');
  });
});

describe('skillScore', () => {
  it.each(['2-0', '101-98', '0-0', '999-999'])('valid %s', (v) =>
    expect(parseSkillScore(v)).not.toBeNull(),
  );
  it.each(['abc', '<script>', '1000-0', '-1-2', '2 -0', ''])('invalid %s', (v) =>
    expect(parseSkillScore(v)).toBeNull(),
  );
  it('basketball forbids equal score', () => {
    expect(isSkillScoreAllowed('100-100', 'BASKETBALL')).toBe(false);
    expect(isSkillScoreAllowed('1-1', 'FOOTBALL')).toBe(true);
  });
  it('exact', () => {
    expect(isExactSkillScore('2-0', 2, 0)).toBe(true);
    expect(isExactSkillScore('2-0', 2, 1)).toBe(false);
    expect(isExactSkillScore(null, 2, 0)).toBe(false);
    expect(isExactSkillScore('2-0', null, null)).toBe(false);
  });
});

describe('isDevToolsEnabled (fail-closed)', () => {
  it.each(['development', 'staging', 'preview'])('open for %s', (v) =>
    expect(isDevToolsEnabled(v)).toBe(true),
  );
  it.each([undefined, '', 'production', 'prod', 'Production', 'stagingg'])('closed for %s', (v) =>
    expect(isDevToolsEnabled(v)).toBe(false),
  );
});

describe('prizePerWinner', () => {
  it('floors in cents: 100.01 / 2 = 50.00', () => expect(prizePerWinner(10001n, 2)).toBe(5000n));
});
