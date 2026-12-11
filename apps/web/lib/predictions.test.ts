import { describe, expect, it } from 'vitest';
import { buildPredictionItems } from './predictions';
import { safeCallbackPath } from './safe-callback';

describe('buildPredictionItems', () => {
  it('отменённый/завершённый матч с сохранённым прогнозом не попадает в тело', () => {
    const matches = [
      { id: 'a', sport: 'FOOTBALL' as const, status: 'SCHEDULED' as const },
      { id: 'b', sport: 'FOOTBALL' as const, status: 'CANCELLED' as const },
      { id: 'c', sport: 'BASKETBALL' as const, status: 'FINISHED' as const },
      { id: 'd', sport: 'FOOTBALL' as const, status: 'LIVE' as const },
    ];
    const rows = {
      a: { pick: 'X' as const, home: '1', away: '1' },
      b: { pick: '1' as const, home: '', away: '' },
      c: { pick: '2' as const, home: '', away: '' },
      d: { pick: null, home: '', away: '' },
    };
    expect(buildPredictionItems(matches, rows)).toEqual([
      { matchId: 'a', pick: 'DRAW', skillScore: '1-1' },
    ]);
  });
});

describe('safeCallbackPath', () => {
  it.each([
    ['/\\evil.example', '/tournaments'],
    ['//evil.example', '/tournaments'],
    ['https://evil.example', '/tournaments'],
    ['/a\tb', '/tournaments'],
    ['/.//evil.example', '/tournaments'],
    ['/..//evil.example', '/tournaments'],
    ['/a/..//evil.example', '/tournaments'],
    ['/a/./b', '/a/b'],
    [undefined, '/tournaments'],
    ['/tournaments/x?y=1#z', '/tournaments/x?y=1#z'],
  ])('%s → %s', (input, out) => {
    expect(safeCallbackPath(input)).toBe(out);
  });
});
