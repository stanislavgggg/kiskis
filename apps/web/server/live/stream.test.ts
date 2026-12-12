import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  LIVE_EVENT_DATA_SCHEMAS,
  LIVE_LIMITS,
  LIVE_TIMING,
  type Clock,
  type TournamentGridResponse,
} from '@kiskis/shared';
import { createInMemoryLiveBus, parseLiveMessage } from './bus';
import { assembleGrid, matchEventFromGrid, type GridSource } from './grid';
import { acquireStreamSlot, createLiveStream, resetStreamLimits, streamStats } from './stream';

const NOW = new Date('2027-03-10T12:00:00.000Z');
const clock: Clock = { now: () => new Date(NOW) };

const source = (over: Partial<GridSource> = {}): GridSource => ({
  now: NOW,
  tournament: {
    id: 't1',
    slug: 't-1',
    name: 'T',
    sport: 'FOOTBALL',
    status: 'RUNNING',
    prizePool: '100.00',
  },
  entryGroups: [{ status: 'ALIVE', count: 2, eliminatedInRound: null, eliminationReason: null }],
  winners: [],
  rounds: [
    {
      id: 'r1',
      index: 1,
      status: 'PENDING',
      lockAt: new Date(NOW.getTime() + 3600_000),
      postponedAt: null,
      needsAdminDecision: false,
      matches: [
        {
          id: 'm1',
          sport: 'FOOTBALL',
          status: 'SCHEDULED',
          startsAt: new Date(NOW.getTime() + 7200_000),
          originalStartsAt: null,
          league: 'L',
          competition: null,
          stage: null,
          venue: null,
          home: 'H',
          away: 'A',
          homeLogoUrl: null,
          awayLogoUrl: null,
          homeScore: null,
          awayScore: null,
          winner: null,
        },
      ],
    },
  ],
  pickCounts: new Map([['m1', { total: 2, HOME: 1, DRAW: 0, AWAY: 1 }]]),
  viewer: null,
  ...over,
});

interface Frame {
  event?: string;
  data?: unknown;
  retry?: number;
}

/** Читает поток и раскладывает кадры SSE. */
function reader(stream: ReadableStream<Uint8Array>) {
  const r = stream.getReader();
  const dec = new TextDecoder();
  let buf = '';
  const frames: Frame[] = [];
  let done = false;
  const pump = (async () => {
    for (;;) {
      const { value, done: d } = await r.read();
      if (d) {
        done = true;
        return;
      }
      buf += dec.decode(value);
      let i: number;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const raw = buf.slice(0, i);
        buf = buf.slice(i + 2);
        const f: Frame = {};
        for (const line of raw.split('\n')) {
          if (line.startsWith('retry: ')) f.retry = Number(line.slice(7));
          else if (line.startsWith('event: ')) f.event = line.slice(7);
          else if (line.startsWith('data: ')) f.data = JSON.parse(line.slice(6));
        }
        frames.push(f);
      }
    }
  })();
  return { frames, isDone: () => done, cancel: () => r.cancel(), pump };
}

const flush = () => vi.advanceTimersByTimeAsync(0);

describe('SSE-поток', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    resetStreamLimits();
  });
  afterEach(() => vi.useRealTimers());

  function open(loadGrid?: () => Promise<TournamentGridResponse>) {
    const bus = createInMemoryLiveBus();
    const release = vi.fn();
    const grid = vi.fn(loadGrid ?? (async () => assembleGrid(source())));
    const stream = createLiveStream({ clock, bus, tournamentId: 't1', loadGrid: grid, release });
    return { bus, release, grid, rd: reader(stream) };
  }

  it('retry: 3000, затем snapshot = тело grid; каждое data проходит схему события', async () => {
    const { rd } = open();
    await flush();
    expect(rd.frames[0]).toEqual({ retry: 3000 });
    expect(rd.frames[1]!.event).toBe('snapshot');
    expect(rd.frames[1]!.data).toEqual(JSON.parse(JSON.stringify(assembleGrid(source()))));
    for (const f of rd.frames.slice(1))
      expect(() => LIVE_EVENT_DATA_SCHEMAS[f.event as 'snapshot'].parse(f.data)).not.toThrow();
  });

  it('ping раз в 15 с с serverNow', async () => {
    const { rd } = open();
    await flush();
    await vi.advanceTimersByTimeAsync(LIVE_TIMING.pingSeconds * 1000);
    await vi.advanceTimersByTimeAsync(LIVE_TIMING.pingSeconds * 1000);
    const pings = rd.frames.filter((f) => f.event === 'ping');
    expect(pings).toHaveLength(2);
    expect(pings[0]!.data).toEqual({ serverNow: NOW.toISOString() });
  });

  it('изменения матча в окне 1 с объединяются; match-событие не содержит распределения 1/X/2 до lockAt', async () => {
    const { rd, bus, grid } = open();
    await flush();
    grid.mockClear();
    await bus.publish({ tournamentId: 't1', kind: 'match', matchIds: ['m1'] });
    await bus.publish({ tournamentId: 't1', kind: 'match', matchIds: ['m1'] });
    await bus.publish({ tournamentId: 't1', kind: 'match', matchIds: ['m1'] });
    await vi.advanceTimersByTimeAsync(LIVE_TIMING.debounceMs - 1);
    expect(rd.frames.filter((f) => f.event === 'match')).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(2);
    const ev = rd.frames.filter((f) => f.event === 'match');
    expect(ev).toHaveLength(1);
    expect(grid).toHaveBeenCalledTimes(1);
    expect(ev[0]!.data).toMatchObject({ roundId: 'r1', my: null });
    const picks = (ev[0]!.data as { match: { picks: unknown } }).match.picks;
    expect(picks).toEqual({ revealed: false, total: 2, HOME: null, DRAW: null, AWAY: null });
  });

  it('изменение раунда/турнира/часов → snapshot (и он поглощает match); вступление → tournament', async () => {
    const { rd, bus } = open();
    await flush();
    await bus.publish({ tournamentId: 't1', kind: 'match', matchIds: ['m1'] });
    await bus.publish({ tournamentId: 't1', kind: 'round' });
    await vi.advanceTimersByTimeAsync(LIVE_TIMING.debounceMs + 1);
    expect(rd.frames.map((f) => f.event)).toEqual([undefined, 'snapshot', 'snapshot']);

    await bus.publish({ tournamentId: 't1', kind: 'entries' });
    await vi.advanceTimersByTimeAsync(LIVE_TIMING.debounceMs + 1);
    const last = rd.frames.at(-1)!;
    expect(last.event).toBe('tournament');
    expect(last.data).toEqual({ serverNow: NOW.toISOString(), aliveCount: 2, totalCount: 2 });

    await bus.publish({ tournamentId: null, kind: 'clock' }); // broadcast
    await vi.advanceTimersByTimeAsync(LIVE_TIMING.debounceMs + 1);
    expect(rd.frames.at(-1)!.event).toBe('snapshot');
  });

  it('match без matchIds и неизвестный матч → snapshot («если сомнение»)', async () => {
    const { rd, bus } = open();
    await flush();
    await bus.publish({ tournamentId: 't1', kind: 'match' });
    await vi.advanceTimersByTimeAsync(LIVE_TIMING.debounceMs + 1);
    await bus.publish({ tournamentId: 't1', kind: 'match', matchIds: ['gone'] });
    await vi.advanceTimersByTimeAsync(LIVE_TIMING.debounceMs + 1);
    expect(rd.frames.slice(1).map((f) => f.event)).toEqual(['snapshot', 'snapshot', 'snapshot']);
  });

  it('сигналы чужого турнира не доходят', async () => {
    const { rd, bus } = open();
    await flush();
    await bus.publish({ tournamentId: 'other', kind: 'round' });
    await vi.advanceTimersByTimeAsync(LIVE_TIMING.debounceMs * 3);
    expect(rd.frames.filter((f) => f.event === 'snapshot')).toHaveLength(1);
  });

  it('закрывается не позже 600 с, освобождает слот и отписывается', async () => {
    const { rd, release, bus } = open();
    await flush();
    await vi.advanceTimersByTimeAsync(LIVE_TIMING.streamMaxSeconds * 1000 + 10);
    expect(rd.isDone()).toBe(true);
    expect(release).toHaveBeenCalledTimes(1);
    const before = rd.frames.length;
    await bus.publish({ tournamentId: 't1', kind: 'round' });
    await vi.advanceTimersByTimeAsync(5000);
    expect(rd.frames.length).toBe(before);
  });

  it('отмена клиентом освобождает слот', async () => {
    const { rd, release } = open();
    await flush();
    await rd.cancel();
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('турнир стал недоступен (404) при первом снимке → поток закрывается без события', async () => {
    const { rd, release } = open(async () => {
      throw new ApiError('NOT_FOUND', 'Tournament not found');
    });
    await flush();
    expect(rd.isDone()).toBe(true);
    expect(rd.frames.filter((f) => f.event)).toHaveLength(0);
    expect(release).toHaveBeenCalled();
  });

  it('ошибка загрузки при изменении не рвёт поток и не шлёт мусор', async () => {
    let fail = false;
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { rd, bus } = open(async () => {
      if (fail) throw new Error('db down');
      return assembleGrid(source());
    });
    await flush();
    fail = true;
    await bus.publish({ tournamentId: 't1', kind: 'round' });
    await vi.advanceTimersByTimeAsync(LIVE_TIMING.debounceMs + 1);
    expect(rd.isDone()).toBe(false);
    expect(rd.frames.filter((f) => f.event === 'snapshot')).toHaveLength(1);
    err.mockRestore();
  });

  it('мой пик в match-событии (viewer) — только по моему матчу', async () => {
    const viewer = {
      status: 'ALIVE' as const,
      eliminatedInRound: null,
      eliminationReason: null,
      picks: new Map([['m1', { pick: 'DRAW' as const, skillScore: null }]]),
    };
    const { rd, bus } = open(async () => assembleGrid(source({ viewer })));
    await flush();
    await bus.publish({ tournamentId: 't1', kind: 'match', matchIds: ['m1'] });
    await vi.advanceTimersByTimeAsync(LIVE_TIMING.debounceMs + 1);
    const ev = rd.frames.find((f) => f.event === 'match')!.data as { my: { pick: string } };
    expect(ev.my.pick).toBe('DRAW');
    expect(matchEventFromGrid(assembleGrid(source({ viewer })), 'm1')!.my!.pick).toBe('DRAW');
  });
});

describe('лимиты потоков', () => {
  beforeEach(() => resetStreamLimits());

  it('6-й поток с одного IP — 429 TOO_MANY_STREAMS; освобождение возвращает слот (идемпотентно)', () => {
    const rel = Array.from({ length: LIVE_LIMITS.maxStreamsPerIp }, () =>
      acquireStreamSlot('1.1.1.1'),
    );
    expect(() => acquireStreamSlot('1.1.1.1')).toThrowError(ApiError);
    try {
      acquireStreamSlot('1.1.1.1');
    } catch (e) {
      expect((e as ApiError).code).toBe('TOO_MANY_STREAMS');
      expect((e as ApiError).status).toBe(429);
    }
    expect(() => acquireStreamSlot('2.2.2.2')()).not.toThrow(); // другой IP не затронут
    rel[0]!();
    rel[0]!(); // повторное освобождение не освобождает чужой слот
    acquireStreamSlot('1.1.1.1');
    expect(() => acquireStreamSlot('1.1.1.1')).toThrowError(ApiError);
  });

  it('лимит на процесс', () => {
    for (let i = 0; i < LIVE_LIMITS.maxStreamsPerProcess; i++) acquireStreamSlot(`ip-${i}`);
    expect(streamStats().perProcess).toBe(LIVE_LIMITS.maxStreamsPerProcess);
    expect(() => acquireStreamSlot('another')).toThrowError(/Too many/);
  });
});

describe('шина', () => {
  it('parseLiveMessage: мусор и лишние поля игнорируются', () => {
    expect(parseLiveMessage('nope')).toBeNull();
    expect(parseLiveMessage('{"tournamentId":"t","kind":"zzz"}')).toBeNull();
    expect(parseLiveMessage('{"tournamentId":"t","kind":"round","x":1}')).toBeNull();
    expect(parseLiveMessage('{"tournamentId":null,"kind":"clock"}')).toEqual({
      tournamentId: null,
      kind: 'clock',
    });
  });
});
