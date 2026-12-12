import { describe, expect, it } from 'vitest';
import { tournamentGridResponseSchema, type TournamentGridResponse } from '@kiskis/shared';
import {
  assembleGrid,
  currentRoundId,
  matchEventFromGrid,
  roundAggregates,
  type EntryGroup,
  type GridSource,
  type GridSrcMatch,
  type GridSrcRound,
} from './grid';

const NOW = new Date('2027-03-10T12:00:00.000Z');
const at = (min: number) => new Date(NOW.getTime() + min * 60_000);

const mkMatch = (id: string, over: Partial<GridSrcMatch> = {}): GridSrcMatch => ({
  id,
  sport: 'FOOTBALL',
  status: 'SCHEDULED',
  startsAt: at(180),
  originalStartsAt: null,
  league: 'Some League',
  competition: null,
  stage: null,
  venue: null,
  home: `H-${id}`,
  away: `A-${id}`,
  homeLogoUrl: null,
  awayLogoUrl: null,
  homeScore: null,
  awayScore: null,
  winner: null,
  ...over,
});
const mkRound = (id: string, index: number, over: Partial<GridSrcRound> = {}): GridSrcRound => ({
  id,
  index,
  status: 'PENDING',
  lockAt: at(120),
  postponedAt: null,
  needsAdminDecision: false,
  matches: [mkMatch(`${id}m1`), mkMatch(`${id}m2`, { startsAt: at(200) })],
  ...over,
});
const grp = (
  status: EntryGroup['status'],
  count: number,
  eliminatedInRound: number | null = null,
  eliminationReason: EntryGroup['eliminationReason'] = null,
): EntryGroup => ({ status, count, eliminatedInRound, eliminationReason });

function src(over: Partial<GridSource> = {}): GridSource {
  return {
    now: NOW,
    tournament: {
      id: 't1',
      slug: 't-1',
      name: 'T',
      sport: 'FOOTBALL',
      status: 'RUNNING',
      prizePool: '100.00',
    },
    entryGroups: [grp('ALIVE', 2)],
    winners: [],
    rounds: [
      mkRound('r1', 1, {
        status: 'SETTLED',
        lockAt: at(-1000),
        matches: [
          mkMatch('a', {
            status: 'FINISHED',
            winner: 'HOME',
            homeScore: 2,
            awayScore: 0,
            startsAt: at(-900),
          }),
        ],
      }),
      mkRound('r2', 2),
    ],
    pickCounts: new Map([
      ['a', { total: 2, HOME: 2, DRAW: 0, AWAY: 0 }],
      ['r2m1', { total: 2, HOME: 1, DRAW: 0, AWAY: 1 }],
    ]),
    viewer: null,
    ...over,
  };
}

const parse = (g: TournamentGridResponse) => tournamentGridResponseSchema.parse(g);

describe('assembleGrid — видимость пиков', () => {
  it('до lockAt распределение 1/X/2 скрыто, total виден', () => {
    const g = parse(assembleGrid(src()));
    const r2 = g.rounds[1]!;
    expect(r2.picksOpen).toBe(true);
    expect(r2.picksRevealed).toBe(false);
    expect(r2.matches[0]!.picks).toEqual({
      revealed: false,
      total: 2,
      HOME: null,
      DRAW: null,
      AWAY: null,
    });
    expect(JSON.stringify(g.rounds[1])).not.toMatch(/"HOME":\d/);
  });

  it('ровно в lockAt — раскрыто, даже если воркер ещё не закрыл (status PENDING)', () => {
    const s = src({ rounds: [mkRound('r2', 2, { lockAt: NOW })] });
    const r = parse(assembleGrid(s)).rounds[0]!;
    expect(r.status).toBe('PENDING');
    expect(r.phase).toBe('CLOSED');
    expect(r.picksOpen).toBe(false);
    expect(r.picksRevealed).toBe(true);
    expect(r.matches[0]!.picks).toEqual({ revealed: true, total: 2, HOME: 1, DRAW: 0, AWAY: 1 });
  });

  it('за 1 мс до lockAt — скрыто', () => {
    const s = src({ rounds: [mkRound('r2', 2, { lockAt: new Date(NOW.getTime() + 1) })] });
    expect(parse(assembleGrid(s)).rounds[0]!.picksRevealed).toBe(false);
  });

  it('пауза после lockAt снова скрывает пики; приём при этом закрыт', () => {
    const s = src({
      rounds: [mkRound('r2', 2, { lockAt: at(-5), status: 'LOCKED', needsAdminDecision: true })],
    });
    const r = parse(assembleGrid(s)).rounds[0]!;
    expect(r.phase).toBe('ON_HOLD');
    expect(r.holdReason).toBe('MATCH_MOVED');
    expect(r.picksRevealed).toBe(false);
    expect(r.matches[0]!.picks.HOME).toBeNull();
  });

  it('перенос раунда в будущее скрывает пики снова', () => {
    const s = src({ rounds: [mkRound('r2', 2, { lockAt: at(60), postponedAt: at(-10) })] });
    const r = parse(assembleGrid(s)).rounds[0]!;
    expect(r.phase).toBe('OPEN');
    expect(r.postponedAt).toBe(at(-10).toISOString());
    expect(r.picksRevealed).toBe(false);
  });

  it('турнир FINISHED: нерассчитанный раунд — CLOSED, приём закрыт, пики раскрыты', () => {
    const s = src({
      tournament: {
        id: 't1',
        slug: 't-1',
        name: 'T',
        sport: 'FOOTBALL',
        status: 'FINISHED',
        prizePool: '100.00',
      },
      rounds: [mkRound('r2', 2, { lockAt: at(500) })],
    });
    const r = parse(assembleGrid(s)).rounds[0]!;
    expect(r.phase).toBe('CLOSED');
    expect(r.picksOpen).toBe(false);
    expect(r.picksRevealed).toBe(true);
  });
});

describe('assembleGrid — агрегаты, паузы, счёт', () => {
  it('прошли/выбыли/исключены считаются только у SETTLED-раунда', () => {
    const s = src({
      entryGroups: [
        grp('ALIVE', 3),
        grp('ELIMINATED', 2, 1, 'ROUND'),
        grp('ELIMINATED', 1, 1, 'BAN'),
        grp('ELIMINATED', 4, 0 + 2, 'ROUND'), // выбыли позже — в раунде 1 были «в игре»
        grp('ELIMINATED', 1, null, 'BAN'), // бан без раунда — ни в одном
      ],
    });
    const g = parse(assembleGrid(s));
    const r1 = g.rounds[0]!;
    expect(r1.eliminatedCount).toBe(2);
    expect(r1.bannedCount).toBe(1);
    // inPlay = ALIVE 3 + 2 + 1 + 4 = 10; survived = 10 - 2 - 1
    expect(r1.survivedCount).toBe(7);
    const r2 = g.rounds[1]!;
    expect([r2.survivedCount, r2.eliminatedCount, r2.bannedCount]).toEqual([null, null, null]);
    expect(g.tournament.aliveCount).toBe(3);
    expect(g.tournament.totalCount).toBe(11);
    expect(roundAggregates(s.entryGroups, 2).inPlay).toBe(7); // ALIVE 3 + выбывшие в раунде 2 (4)
  });

  it('все матчи отменены → ALL_CANCELLED; не отменённые и непаузные — null', () => {
    const s = src({
      rounds: [
        mkRound('r2', 2, {
          status: 'LOCKED',
          lockAt: at(-5),
          needsAdminDecision: true,
          matches: [
            mkMatch('x', { status: 'CANCELLED' }),
            mkMatch('y', { status: 'CANCELLED', startsAt: at(200) }),
          ],
        }),
      ],
    });
    const r = parse(assembleGrid(s)).rounds[0]!;
    expect(r.holdReason).toBe('ALL_CANCELLED');
    expect(r.matches.map((m) => m.status)).toEqual(['CANCELLED', 'CANCELLED']); // CANCELLED отдаются
    expect(parse(assembleGrid(src())).rounds[1]!.holdReason).toBeNull();
  });

  it('счёт: null у SCHEDULED/CANCELLED, как есть у LIVE и FINISHED; winner только у FINISHED', () => {
    const s = src({
      rounds: [
        mkRound('r2', 2, {
          status: 'LOCKED',
          lockAt: at(-5),
          matches: [
            mkMatch('sch', { homeScore: 5, awayScore: 5, startsAt: at(1) }),
            mkMatch('liv', {
              status: 'LIVE',
              homeScore: 1,
              awayScore: 0,
              winner: 'HOME',
              startsAt: at(2),
            }),
            mkMatch('fin', {
              status: 'FINISHED',
              homeScore: 1,
              awayScore: 1,
              winner: 'DRAW',
              startsAt: at(3),
            }),
            mkMatch('can', { status: 'CANCELLED', homeScore: 3, awayScore: 3, startsAt: at(4) }),
          ],
        }),
      ],
    });
    const m = Object.fromEntries(parse(assembleGrid(s)).rounds[0]!.matches.map((x) => [x.id, x]));
    expect([m.sch!.homeScore, m.sch!.awayScore, m.sch!.winner]).toEqual([null, null, null]);
    expect([m.liv!.homeScore, m.liv!.awayScore, m.liv!.winner]).toEqual([1, 0, null]);
    expect([m.fin!.homeScore, m.fin!.awayScore, m.fin!.winner]).toEqual([1, 1, 'DRAW']);
    expect([m.can!.homeScore, m.can!.awayScore]).toEqual([null, null]);
  });

  it('перенесённый матч: originalStartsAt ≠ startsAt; league из соревнования', () => {
    const s = src({
      rounds: [
        mkRound('r2', 2, {
          matches: [
            mkMatch('mv', {
              startsAt: at(300),
              originalStartsAt: at(180),
              competition: {
                id: 'c1',
                name: 'Premier League',
                type: 'LEAGUE',
                country: 'England',
                logoUrl: null,
              },
            }),
          ],
        }),
      ],
    });
    const m = parse(assembleGrid(s)).rounds[0]!.matches[0]!;
    expect(m.originalStartsAt).toBe(at(180).toISOString());
    expect(m.league).toBe('Premier League');
  });

  it('раунды по index ↑, матчи по startsAt ↑ и id ↑; currentRoundId — минимальный PENDING/LOCKED', () => {
    const s = src({
      rounds: [
        mkRound('r3', 3),
        mkRound('r1', 1, { status: 'SETTLED' }),
        mkRound('r2', 2, {
          status: 'LOCKED',
          matches: [
            mkMatch('b', { startsAt: at(10) }),
            mkMatch('a', { startsAt: at(10) }),
            mkMatch('c', { startsAt: at(5) }),
          ],
        }),
      ],
    });
    const g = assembleGrid(s);
    expect(g.rounds.map((r) => r.id)).toEqual(['r1', 'r2', 'r3']);
    expect(g.rounds[1]!.matches.map((m) => m.id)).toEqual(['c', 'a', 'b']);
    expect(g.tournament.currentRoundId).toBe('r2');
    expect(currentRoundId([{ id: 'x', index: 1, status: 'SETTLED' }])).toBeNull();
  });

  it('победители — publicName, без идентификаторов; ответ без PII-ключей', () => {
    const g = parse(assembleGrid(src({ winners: ['SeedAlpha'] })));
    expect(g.tournament.winners).toEqual([{ publicName: 'SeedAlpha' }]);
    const json = JSON.stringify(g);
    for (const k of [
      'email',
      'userId',
      'entryId',
      'walletAddress',
      'provider',
      'externalId',
      'overridden',
    ])
      expect(json).not.toContain(k);
  });
});

describe('assembleGrid — my', () => {
  const viewer = (over = {}) => ({
    status: 'ALIVE' as const,
    eliminatedInRound: null,
    eliminationReason: null,
    picks: new Map<string, { pick: 'HOME' | 'DRAW' | 'AWAY'; skillScore: string | null }>(),
    ...over,
  });

  it('нет участия → my = null', () => {
    expect(assembleGrid(src()).my).toBeNull();
  });

  it('живой: SURVIVED в рассчитанном, PENDING в текущем; исходы CORRECT / OPEN', () => {
    const v = viewer({ picks: new Map([['a', { pick: 'HOME', skillScore: '2-0' }]]) });
    const my = parse(assembleGrid(src({ viewer: v }))).my!;
    expect(my.rounds[0]).toMatchObject({ roundId: 'r1', result: 'SURVIVED' });
    expect(my.rounds[0]!.matches[0]).toEqual({
      matchId: 'a',
      pick: 'HOME',
      skillScore: '2-0',
      outcome: 'CORRECT',
    });
    expect(my.rounds[1]!.result).toBe('PENDING');
    expect(my.rounds[1]!.matches.map((m) => m.outcome)).toEqual(['OPEN', 'OPEN']);
  });

  it('ничья при выборе 1 — WRONG; отменённый матч — VOID; живой счёт исход не решает (PENDING)', () => {
    const s = src({
      rounds: [
        mkRound('r2', 2, {
          status: 'LOCKED',
          lockAt: at(-5),
          matches: [
            mkMatch('d', { status: 'FINISHED', winner: 'DRAW', startsAt: at(1) }),
            mkMatch('c', { status: 'CANCELLED', startsAt: at(2) }),
            mkMatch('l', { status: 'LIVE', homeScore: 3, awayScore: 0, startsAt: at(3) }),
            mkMatch('n', { startsAt: at(4) }),
          ],
        }),
      ],
      viewer: viewer({
        picks: new Map([
          ['d', { pick: 'HOME', skillScore: null }],
          ['l', { pick: 'HOME', skillScore: null }],
        ]),
      }),
    });
    const out = Object.fromEntries(
      parse(assembleGrid(s)).my!.rounds[0]!.matches.map((m) => [m.matchId, m.outcome]),
    );
    expect(out).toEqual({ d: 'WRONG', c: 'VOID', l: 'PENDING', n: 'MISSED' });
  });

  it('выбыл в раунде 1: ELIMINATED там, OUT/NOT_IN_PLAY дальше; пропуск → MISSED', () => {
    const v = viewer({ status: 'ELIMINATED', eliminatedInRound: 1, eliminationReason: 'ROUND' });
    const my = parse(assembleGrid(src({ viewer: v }))).my!;
    expect(my.rounds.map((r) => r.result)).toEqual(['ELIMINATED', 'OUT']);
    expect(my.rounds[0]!.matches[0]!.outcome).toBe('MISSED');
    expect(my.rounds[1]!.matches.map((m) => m.outcome)).toEqual(['NOT_IN_PLAY', 'NOT_IN_PLAY']);
  });

  it('бан в раунде 2 без прогноза: BANNED + NOT_IN_PLAY при закрытом приёме', () => {
    const s = src({
      rounds: [
        mkRound('r1', 1, { status: 'SETTLED' }),
        mkRound('r2', 2, { status: 'LOCKED', lockAt: at(-5) }),
      ],
      viewer: viewer({ status: 'ELIMINATED', eliminatedInRound: 2, eliminationReason: 'BAN' }),
    });
    const my = parse(assembleGrid(s)).my!;
    expect(my.rounds[1]!.result).toBe('BANNED');
    expect(my.rounds[1]!.matches[0]!.outcome).toBe('NOT_IN_PLAY');
  });

  it('победитель: WON в последнем рассчитанном раунде', () => {
    const s = src({
      tournament: {
        id: 't1',
        slug: 't-1',
        name: 'T',
        sport: 'FOOTBALL',
        status: 'FINISHED',
        prizePool: '100.00',
      },
      rounds: [mkRound('r1', 1, { status: 'SETTLED' }), mkRound('r2', 2, { status: 'SETTLED' })],
      viewer: viewer({ status: 'WINNER' }),
    });
    expect(parse(assembleGrid(s)).my!.rounds.map((r) => r.result)).toEqual(['SURVIVED', 'WON']);
  });
});

describe('matchEventFromGrid', () => {
  it('матч и мой пик; нет матча → null; распределение до lockAt скрыто', () => {
    const v = {
      status: 'ALIVE' as const,
      eliminatedInRound: null,
      eliminationReason: null,
      picks: new Map([['r2m1', { pick: 'AWAY' as const, skillScore: null }]]),
    };
    const g = assembleGrid(src({ viewer: v }));
    const ev = matchEventFromGrid(g, 'r2m1')!;
    expect(ev.roundId).toBe('r2');
    expect(ev.my).toMatchObject({ matchId: 'r2m1', pick: 'AWAY' });
    expect(ev.match.picks).toEqual({
      revealed: false,
      total: 2,
      HOME: null,
      DRAW: null,
      AWAY: null,
    });
    expect(matchEventFromGrid(g, 'nope')).toBeNull();
    expect(matchEventFromGrid(assembleGrid(src()), 'r2m1')!.my).toBeNull();
  });
});
