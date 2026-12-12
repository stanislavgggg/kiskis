import { describe, expect, it, vi } from 'vitest';
import type { LiveUpdateMessage } from '@kiskis/shared';
import type { Deps } from '../deps';
import { collectLive, flushLive, queueLive, queueLiveMatches, queueLiveRound } from './collect';

function deps(published: LiveUpdateMessage[]): Deps {
  return {
    db: {
      round: {
        findUnique: async ({ where }: { where: { id: string } }) =>
          where.id === 'gone' ? null : { tournamentId: `t-of-${where.id}` },
      },
      match: {
        findMany: async ({ where }: { where: { id: { in: string[] } } }) =>
          where.id.in
            .filter((id) => id !== 'free')
            .map((id) => ({ id, round: { tournamentId: id.startsWith('b') ? 't2' : 't1' } })),
      },
    },
    publishLive: async (m: LiveUpdateMessage) => {
      published.push(m);
    },
  } as unknown as Deps;
}

describe('сбор live-сигналов', () => {
  it('вне контекста запроса queue* — no-op', () => {
    expect(() => queueLive({ tournamentId: 't', kind: 'round' })).not.toThrow();
  });

  it('дедуплицирует сигналы одного вида и склеивает matchIds по турнирам', async () => {
    const { items } = await collectLive(async () => {
      queueLiveMatches(['a1', 'a2']);
      queueLiveMatches(['a1', 'b1']);
      queueLiveMatches(['free']); // матч без раунда — сигнала нет
      queueLiveRound('r1');
      queueLiveRound('r1');
      queueLive({ tournamentId: 't9', kind: 'entries' });
      queueLive({ tournamentId: null, kind: 'clock' });
      queueLiveRound('gone');
    });
    const out: LiveUpdateMessage[] = [];
    await flushLive(deps(out), items);
    const key = (m: LiveUpdateMessage) => `${m.tournamentId}|${m.kind}`;
    expect(out.map(key).sort()).toEqual(
      ['t1|match', 't2|match', 't-of-r1|round', 't9|entries', 'null|clock'].sort(),
    );
    expect(out.find((m) => key(m) === 't1|match')!.matchIds!.sort()).toEqual(['a1', 'a2']);
  });

  it('сбой публикации не пробрасывается; без publishLive — ничего', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const bad = {
      ...deps([]),
      publishLive: async () => {
        throw new Error('redis down');
      },
    } as Deps;
    const { items } = await collectLive(async () =>
      queueLive({ tournamentId: 't', kind: 'round' }),
    );
    await expect(flushLive(bad, items)).resolves.toBeUndefined();
    await expect(
      flushLive({ ...deps([]), publishLive: undefined } as Deps, items),
    ).resolves.toBeUndefined();
    err.mockRestore();
  });
});
