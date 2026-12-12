import { describe, expect, it } from 'vitest';
import { patchMeBodySchema, putPredictionsBodySchema } from './player';
import { adminMatchOverrideSchema, logoUrlSchema } from './admin';
import { AUDIT_META_SCHEMAS, ADMIN_ACTIONS } from '../auditMeta';
import {
  publicEmptyQuerySchema,
  publicHomeMatchSchema,
  publicLeaderboardTopResponseSchema,
  publicLeaderboardTopRowSchema,
  publicNextDeadlineResponseSchema,
  publicResultItemSchema,
  publicResultsQuerySchema,
  publicRunningTournamentsQuerySchema,
  publicRunningTournamentsResponseSchema,
  publicStatsResponseSchema,
  publicUpcomingQuerySchema,
  publicUpcomingResponseSchema,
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
  it('nested tournament/round and wrappers are strict (GGG-162)', () => {
    expect(
      publicHomeMatchSchema.safeParse({
        ...match,
        tournament: { ...match.tournament, prizePool: '1.00' },
      }).success,
    ).toBe(false);
    expect(
      publicHomeMatchSchema.safeParse({ ...match, round: { ...match.round, status: 'PENDING' } })
        .success,
    ).toBe(false);
    expect(publicUpcomingResponseSchema.safeParse({ items: [], nextCursor: null }).success).toBe(
      false,
    );
    const nd = {
      item: {
        tournament: {
          id: 't1',
          slug: 'seed',
          name: 'Seed',
          sport: 'FOOTBALL',
          status: 'RUNNING',
          prizePool: '50.00',
          asset: 'USDT',
          aliveCount: 2,
          totalCount: 2,
        },
        round: { id: 'r2', index: 2, lockAt: '2027-03-10T14:00:00.000Z', postponedAt: null },
        matches: [],
      },
    };
    expect(publicNextDeadlineResponseSchema.safeParse(nd).success).toBe(true);
    expect(publicNextDeadlineResponseSchema.safeParse({ item: null }).success).toBe(true);
    expect(
      publicNextDeadlineResponseSchema.safeParse({
        item: { ...nd.item, tournament: { ...nd.item.tournament, prizePerWinner: '1.00' } },
      }).success,
    ).toBe(false);
    expect(
      publicNextDeadlineResponseSchema.safeParse({
        item: { ...nd.item, round: { ...nd.item.round, needsAdminDecision: false } },
      }).success,
    ).toBe(false);
    expect(publicNextDeadlineResponseSchema.safeParse({ ...nd, extra: 1 }).success).toBe(false);
  });

  it('running tournaments: query, RUNNING only, strict, empty state', () => {
    expect(publicRunningTournamentsQuerySchema.parse({})).toEqual({ limit: 6 });
    expect(publicRunningTournamentsQuerySchema.parse({ limit: '12' })).toEqual({ limit: 12 });
    expect(publicRunningTournamentsQuerySchema.safeParse({ limit: '13' }).success).toBe(false);
    expect(publicRunningTournamentsQuerySchema.safeParse({ limit: '0' }).success).toBe(false);
    expect(publicRunningTournamentsQuerySchema.safeParse({ status: 'OPEN' }).success).toBe(false);
    const t = {
      id: 't1',
      slug: 'seed-running',
      name: 'Seed Running',
      sport: 'FOOTBALL',
      status: 'RUNNING',
      startAt: '2027-03-08T12:00:00.000Z',
      prizePool: '50.00',
      asset: 'USDT',
      aliveCount: 2,
      totalCount: 2,
      nextLockAt: '2027-03-10T14:00:00.000Z',
    };
    expect(publicRunningTournamentsResponseSchema.safeParse({ items: [] }).success).toBe(true);
    expect(publicRunningTournamentsResponseSchema.safeParse({ items: [t] }).success).toBe(true);
    expect(
      publicRunningTournamentsResponseSchema.safeParse({ items: [{ ...t, nextLockAt: null }] })
        .success,
    ).toBe(true);
    for (const status of ['DRAFT', 'OPEN', 'FINISHED']) {
      expect(
        publicRunningTournamentsResponseSchema.safeParse({ items: [{ ...t, status }] }).success,
      ).toBe(false);
    }
    expect(
      publicRunningTournamentsResponseSchema.safeParse({ items: [{ ...t, prizePool: '50' }] })
        .success,
    ).toBe(false);
    for (const extra of ['rounds', 'winners', 'endAt', 'userId', 'email']) {
      expect(
        publicRunningTournamentsResponseSchema.safeParse({ items: [{ ...t, [extra]: 'x' }] })
          .success,
      ).toBe(false);
    }
    expect(
      publicRunningTournamentsResponseSchema.safeParse({ items: Array(13).fill(t) }).success,
    ).toBe(false);
    expect(
      publicRunningTournamentsResponseSchema.safeParse({ items: [], nextCursor: null }).success,
    ).toBe(false);
  });

  it('stats: strict (GGG-162)', () => {
    const s = {
      players: 8,
      alivePlayers: 2,
      activeTournaments: 3,
      prizePool: '250.00',
      prizesPaid: '0.00',
      asset: 'USDT',
      featuredTournamentId: null,
    };
    expect(publicStatsResponseSchema.safeParse({ ...s, totalUsers: 9 }).success).toBe(false);
  });
});
