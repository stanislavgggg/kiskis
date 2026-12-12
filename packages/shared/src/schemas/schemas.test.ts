import { describe, expect, it } from 'vitest';
import { patchMeBodySchema, putPredictionsBodySchema } from './player';
import { adminMatchOverrideSchema, logoUrlSchema } from './admin';
import { AUDIT_META_SCHEMAS, ADMIN_ACTIONS } from '../auditMeta';
import {
  publicEmptyQuerySchema,
  publicHomeMatchSchema,
  publicLeaderboardTopResponseSchema,
  publicLeaderboardTopRowSchema,
  publicResultItemSchema,
  publicResultsQuerySchema,
  publicStatsResponseSchema,
  publicUpcomingQuerySchema,
} from './public';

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
    expect(ADMIN_ACTIONS).toHaveLength(19);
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

describe('public home schemas (API_CONTRACT §4.1)', () => {
  const match = {
    id: 'm1',
    sport: 'FOOTBALL',
    status: 'FINISHED',
    startsAt: '2027-03-09T18:00:00.000Z',
    league: 'Seed League',
    competition: null,
    stage: null,
    venue: null,
    home: 'A',
    away: 'B',
    homeLogoUrl: null,
    awayLogoUrl: null,
    homeScore: 2,
    awayScore: 0,
    winner: 'HOME',
    tournament: { id: 't1', slug: 'seed', name: 'Seed' },
    round: { id: 'r1', index: 1, lockAt: '2027-03-09T16:00:00.000Z' },
  };

  it('query: defaults, bounds, unknown params', () => {
    expect(publicUpcomingQuerySchema.parse({})).toEqual({ limit: 12 });
    expect(publicResultsQuerySchema.parse({})).toEqual({ limit: 6 });
    expect(publicResultsQuerySchema.parse({ limit: '24' })).toEqual({ limit: 24 });
    expect(publicResultsQuerySchema.safeParse({ limit: '25' }).success).toBe(false);
    expect(publicUpcomingQuerySchema.safeParse({ limit: '0' }).success).toBe(false);
    expect(publicUpcomingQuerySchema.safeParse({ cursor: 'x' }).success).toBe(false);
    expect(publicEmptyQuerySchema.safeParse({ foo: '1' }).success).toBe(false);
  });

  it('match element: no CANCELLED, no extra (non-public) fields', () => {
    expect(publicHomeMatchSchema.safeParse(match).success).toBe(true);
    expect(publicHomeMatchSchema.safeParse({ ...match, status: 'CANCELLED' }).success).toBe(false);
    expect(publicHomeMatchSchema.safeParse({ ...match, provider: 'fake' }).success).toBe(false);
  });

  it('result item: eliminatedCount nullable until SETTLED', () => {
    const r = { ...match, playersCount: 2, eliminatedCount: null };
    expect(publicResultItemSchema.safeParse(r).success).toBe(true);
    expect(publicResultItemSchema.safeParse({ ...r, status: 'LIVE' }).success).toBe(false);
  });

  it('leaderboard top: max 3 rows, no userId', () => {
    const row = {
      position: 1,
      publicName: 'SeedAlpha',
      roundsPassed: 1,
      correctPicks: 2,
      exactSkillScores: 0,
      status: 'ALIVE',
    };
    expect(
      publicLeaderboardTopResponseSchema.safeParse({ tournament: null, items: [] }).success,
    ).toBe(true);
    expect(publicLeaderboardTopRowSchema.safeParse({ ...row, userId: 'u1' }).success).toBe(false);
    expect(
      publicLeaderboardTopResponseSchema.safeParse({
        tournament: null,
        items: [row, row, row, row],
      }).success,
    ).toBe(false);
  });

  it('stats: money strings and asset', () => {
    const s = {
      players: 8,
      alivePlayers: 2,
      activeTournaments: 3,
      prizePool: '250.00',
      prizesPaid: '0.00',
      asset: 'USDT',
      featuredTournamentId: null,
    };
    expect(publicStatsResponseSchema.safeParse(s).success).toBe(true);
    expect(publicStatsResponseSchema.safeParse({ ...s, prizePool: '250' }).success).toBe(false);
  });
});
