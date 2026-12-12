import { PrismaClient, type Match, type Round, type Tournament, type User } from '@kiskis/db';
import type { Clock } from '@kiskis/shared';
import type { SportsProvider } from '@kiskis/engine';
import { setTestDeps, type Deps } from '../deps';

/** Интеграционные тесты требуют Postgres с применёнными миграциями (DATABASE_URL). В CI он есть всегда. */
export const hasDb = Boolean(process.env.DATABASE_URL);
if (!hasDb && process.env.CI) throw new Error('DATABASE_URL is required in CI');

export const db = new PrismaClient();

export class FakeClock implements Clock {
  constructor(private t: Date) {}
  now(): Date {
    return new Date(this.t.getTime());
  }
  set(d: Date | string): void {
    this.t = new Date(d);
  }
}

export const T0 = new Date('2027-03-10T12:00:00.000Z');
export const at = (offsetMs: number, base: Date = T0) => new Date(base.getTime() + offsetMs);
export const H = 3600_000;

export async function resetDb(): Promise<void> {
  // GGG-165: журнал очков защищён триггером append-only (LP001); TRUNCATE ... CASCADE от User задевает его,
  // поэтому сброс тестовой БД — в транзакции с SET LOCAL kiskis.ledger_maintenance = 'on' (как seed симулятора).
  await db.$transaction([
    db.$executeRawUnsafe("SET LOCAL kiskis.ledger_maintenance = 'on'"),
    db.$executeRawUnsafe(
      'TRUNCATE "AdminAuditLog","Prediction","Payout","Entry","Match","Round","Tournament","TrackingClick","TrackingLink","Account","Session","VerificationToken","User" RESTART IDENTITY CASCADE',
    ),
  ]);
}

let seq = 0;
const n = () => ++seq;

export function mkUser(over: Partial<User> = {}): Promise<User> {
  const i = n();
  return db.user.create({ data: { email: `u${i}@example.test`, ...over } });
}

export function mkTournament(
  over: Partial<Omit<Tournament, 'prizePool' | 'prizePerWinner'>> & {
    prizePool?: string;
    prizePerWinner?: string | null;
  } = {},
): Promise<Tournament> {
  const i = n();
  return db.tournament.create({
    data: {
      slug: `t-${i}`,
      name: `Tournament ${i}`,
      sport: 'FOOTBALL',
      prizePool: '100.00',
      startAt: at(0),
      endAt: at(30 * 24 * H),
      status: 'OPEN',
      ...over,
    },
  });
}

export function mkRound(tournamentId: string, over: Partial<Round> = {}): Promise<Round> {
  return db.round.create({
    data: { tournamentId, index: 1, lockAt: at(2 * H), ...over },
  });
}

export function mkMatch(over: Partial<Match> = {}): Promise<Match> {
  const i = n();
  return db.match.create({
    data: {
      source: 'MANUAL',
      sport: 'FOOTBALL',
      league: 'League',
      home: `Home ${i}`,
      away: `Away ${i}`,
      startsAt: at(3 * H),
      ...over,
    },
  });
}

export function mkTrackingLink(over: { code?: string } = {}) {
  const i = n();
  return db.trackingLink.create({ data: { campaign: `c${i}`, code: over.code ?? `CODE${i}` } });
}

/** Турнир + раунд (lockAt = T0+2h) + N матчей (старт T0+3h). */
export async function mkGame(
  opts: {
    sport?: 'FOOTBALL' | 'BASKETBALL';
    matches?: number;
    tournament?: Parameters<typeof mkTournament>[0];
    round?: Partial<Round>;
  } = {},
) {
  const sport = opts.sport ?? 'FOOTBALL';
  const tournament = await mkTournament({ sport, ...opts.tournament });
  const round = await mkRound(tournament.id, opts.round);
  const matches: Match[] = [];
  for (let i = 0; i < (opts.matches ?? 2); i++)
    matches.push(await mkMatch({ sport, roundId: round.id }));
  return { tournament, round, matches };
}

export function mkEntry(
  userId: string,
  tournamentId: string,
  status: 'ALIVE' | 'ELIMINATED' | 'WINNER' = 'ALIVE',
  extra: Record<string, unknown> = {},
) {
  return db.entry.create({ data: { userId, tournamentId, status, ...extra } });
}

/** Подменяет Deps: сессия определяется заголовком `x-test-user` (id пользователя) — как будто Auth.js вернул JWT.sub. */
export function useTestDeps(clock: Clock, provider: SportsProvider | null = null): Deps {
  const deps: Deps = {
    db,
    clock,
    getSessionUserId: async (req) => req.headers.get('x-test-user'),
    getProvider: () => provider,
  };
  setTestDeps(deps);
  return deps;
}

export function call(
  handler: (req: Request, ctx: { params: Promise<Record<string, string>> }) => Promise<Response>,
  opts: {
    method?: string;
    url?: string;
    user?: string | null;
    body?: unknown;
    params?: Record<string, string>;
    headers?: Record<string, string>;
  } = {},
) {
  const headers: Record<string, string> = { ...(opts.headers ?? {}) };
  if (opts.user) headers['x-test-user'] = opts.user;
  if (opts.body !== undefined) headers['content-type'] = 'application/json';
  const req = new Request(opts.url ?? 'http://localhost/api/test', {
    method: opts.method ?? 'GET',
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
  return handler(req, { params: Promise.resolve(opts.params ?? {}) });
}

export async function expectError(res: Response, status: number, code: string): Promise<void> {
  const body = (await res.json()) as { error?: { code: string } };
  if (res.status !== status || body.error?.code !== code) {
    throw new Error(`expected ${status} ${code}, got ${res.status} ${JSON.stringify(body)}`);
  }
}

export const mkAdmin = (over: Partial<User> = {}) => mkUser({ role: 'ADMIN', ...over });

/** Записи журнала (старые сверху) — для проверки «ровно одна запись на мутацию». */
export function auditRows(where: Record<string, unknown> = {}) {
  return db.adminAuditLog.findMany({ where, orderBy: { createdAt: 'asc' } });
}
