import { describe, expect, it } from 'vitest';
import { POSTPONE_GRACE_HOURS } from './config';
import {
  API_SPORTS_STATUS_MAP,
  mapApiSportsStatus,
  resolveMatchState,
  winnerFromScore,
} from './providerStatus';

const T = new Date('2027-03-10T18:00:00.000Z');
const cur = { startsAt: T, originalStartsAt: null };
const plusH = (d: Date, h: number) => new Date(d.getTime() + h * 3_600_000);

describe('mapApiSportsStatus', () => {
  it.each([
    ['NS', 'SCHEDULED'],
    ['TBD', 'SCHEDULED'],
    ['1H', 'LIVE'],
    ['HT', 'LIVE'],
    ['ET', 'LIVE'],
    ['P', 'LIVE'],
    ['Q3', 'LIVE'],
    ['OT', 'LIVE'],
    ['FT', 'FINISHED'],
    ['AET', 'FINISHED'],
    ['PEN', 'FINISHED'],
    ['AOT', 'FINISHED'],
    ['PST', 'POSTPONED'],
    ['POST', 'POSTPONED'],
    ['SUSP', 'SUSPENDED'],
    ['CANC', 'CANCELLED'],
    ['ABD', 'ABANDONED'],
    ['AWD', 'AWARDED'],
    ['WO', 'AWARDED'],
    ['ft', 'FINISHED'],
  ])('%s → %s', (code, expected) => {
    expect(mapApiSportsStatus(code)).toBe(expected);
  });
  it('unknown / empty → null', () => {
    expect(mapApiSportsStatus('???')).toBeNull();
    expect(mapApiSportsStatus(null)).toBeNull();
    expect(mapApiSportsStatus('')).toBeNull();
    expect(Object.keys(API_SPORTS_STATUS_MAP).length).toBeGreaterThan(20);
  });
});

describe('winnerFromScore', () => {
  it('football draw / home / away', () => {
    expect(winnerFromScore('FOOTBALL', 1, 1)).toBe('DRAW');
    expect(winnerFromScore('FOOTBALL', 2, 1)).toBe('HOME');
    expect(winnerFromScore('FOOTBALL', 0, 3)).toBe('AWAY');
  });
  it('basketball tie / missing score → null', () => {
    expect(winnerFromScore('BASKETBALL', 90, 90)).toBeNull();
    expect(winnerFromScore('FOOTBALL', null, 1)).toBeNull();
  });
});

describe('resolveMatchState', () => {
  it('SCHEDULED / LIVE keep status', () => {
    expect(resolveMatchState('FOOTBALL', { status: 'LIVE', startsAt: T }, cur)).toMatchObject({
      status: 'LIVE',
      winner: null,
    });
  });
  it('FINISHED: winner from provider flag wins over score (penalties)', () => {
    const r = resolveMatchState(
      'FOOTBALL',
      { status: 'FINISHED', startsAt: T, winner: 'AWAY', homeScore: 1, awayScore: 1 },
      cur,
    );
    expect(r).toMatchObject({ status: 'FINISHED', winner: 'AWAY', homeScore: 1, awayScore: 1 });
  });
  it('FINISHED football draw by score', () => {
    expect(
      resolveMatchState(
        'FOOTBALL',
        { status: 'FINISHED', startsAt: T, homeScore: 2, awayScore: 2 },
        cur,
      ),
    ).toMatchObject({ status: 'FINISHED', winner: 'DRAW' });
  });
  it('FINISHED basketball tie without winner → null (ждём)', () => {
    expect(
      resolveMatchState(
        'BASKETBALL',
        { status: 'FINISHED', startsAt: T, homeScore: 90, awayScore: 90 },
        cur,
      ),
    ).toBeNull();
  });
  it('FINISHED basketball DRAW from provider is rejected', () => {
    expect(
      resolveMatchState('BASKETBALL', { status: 'FINISHED', startsAt: T, winner: 'DRAW' }, cur),
    ).toBeNull();
  });
  it('FINISHED with no result → null', () => {
    expect(resolveMatchState('FOOTBALL', { status: 'FINISHED', startsAt: T }, cur)).toBeNull();
  });
  it('AWARDED with result → FINISHED; without → CANCELLED', () => {
    expect(
      resolveMatchState(
        'FOOTBALL',
        { status: 'AWARDED', startsAt: T, homeScore: 3, awayScore: 0 },
        cur,
      ),
    ).toMatchObject({ status: 'FINISHED', winner: 'HOME' });
    expect(resolveMatchState('FOOTBALL', { status: 'AWARDED', startsAt: T }, cur)).toMatchObject({
      status: 'CANCELLED',
    });
  });
  it('CANCELLED / ABANDONED → CANCELLED', () => {
    for (const status of ['CANCELLED', 'ABANDONED'] as const)
      expect(resolveMatchState('FOOTBALL', { status, startsAt: T }, cur)?.status).toBe('CANCELLED');
  });
  it.each(['POSTPONED', 'SUSPENDED'] as const)('%s: перенос в пределах 48 ч', (status) => {
    const nu = plusH(T, 10);
    const r = resolveMatchState('FOOTBALL', { status, startsAt: nu }, cur);
    expect(r).toMatchObject({ status: 'SCHEDULED', postponed: true });
    expect(r?.startsAt).toEqual(nu);
    expect(r?.originalStartsAt).toEqual(T);
  });
  it('граница ровно 48 ч — ещё перенос, 48 ч + 1 мс — CANCELLED', () => {
    const edge = new Date(T.getTime() + POSTPONE_GRACE_HOURS * 3_600_000);
    expect(
      resolveMatchState('FOOTBALL', { status: 'POSTPONED', startsAt: edge }, cur)?.status,
    ).toBe('SCHEDULED');
    expect(
      resolveMatchState(
        'FOOTBALL',
        { status: 'POSTPONED', startsAt: new Date(edge.getTime() + 1) },
        cur,
      )?.status,
    ).toBe('CANCELLED');
  });
  it('порог считается от originalStartsAt, а не от текущего startsAt', () => {
    const state = { startsAt: plusH(T, 40), originalStartsAt: T };
    const ok = resolveMatchState(
      'FOOTBALL',
      { status: 'POSTPONED', startsAt: plusH(T, 48) },
      state,
    );
    expect(ok?.status).toBe('SCHEDULED');
    expect(ok?.originalStartsAt).toEqual(T);
    const late = resolveMatchState(
      'FOOTBALL',
      { status: 'POSTPONED', startsAt: plusH(T, 49) },
      state,
    );
    expect(late?.status).toBe('CANCELLED');
  });
  it('время неизвестно → CANCELLED', () => {
    expect(
      resolveMatchState('FOOTBALL', { status: 'POSTPONED', startsAt: null }, cur)?.status,
    ).toBe('CANCELLED');
  });
  it('postponed с тем же временем: original не пишется', () => {
    const r = resolveMatchState('FOOTBALL', { status: 'POSTPONED', startsAt: T }, cur);
    expect(r).toMatchObject({ status: 'SCHEDULED', originalStartsAt: null });
  });
});
