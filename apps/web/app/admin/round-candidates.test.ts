import { describe, expect, it } from 'vitest';
import { buildRoundCandidates } from '../../lib/admin/round-candidates';

const m = (id: string, status: string, startsAt: string) => ({ id, status, startsAt });

describe('buildRoundCandidates', () => {
  it('матчи уже в раунде показываются в любом статусе', () => {
    const own = [
      m('a', 'CANCELLED', '2026-01-02T10:00:00Z'),
      m('b', 'FINISHED', '2026-01-01T10:00:00Z'),
    ];
    expect(buildRoundCandidates(own, []).map((x) => x.id)).toEqual(['b', 'a']);
  });
  it('свободные — только SCHEDULED/LIVE', () => {
    const free = [
      m('c', 'CANCELLED', '2026-01-01T00:00:00Z'),
      m('d', 'FINISHED', '2026-01-01T00:00:00Z'),
      m('e', 'LIVE', '2026-01-03T00:00:00Z'),
      m('f', 'SCHEDULED', '2026-01-02T00:00:00Z'),
    ];
    expect(buildRoundCandidates([], free).map((x) => x.id)).toEqual(['f', 'e']);
  });
  it('дубли схлопываются, побеждает own', () => {
    const r = buildRoundCandidates(
      [m('a', 'CANCELLED', '2026-01-01T00:00:00Z')],
      [m('a', 'SCHEDULED', '2026-01-01T00:00:00Z')],
    );
    expect(r).toHaveLength(1);
    expect(r[0]!.status).toBe('CANCELLED');
  });
});
