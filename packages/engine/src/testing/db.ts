import {
  PrismaClient,
  type Entry,
  type Match,
  type Pick,
  type Round,
  type Tournament,
  type User,
} from '@kiskis/db';
import type { Clock } from '@kiskis/shared';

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
export const H = 3_600_000;
export const at = (offsetMs: number, base: Date = T0) => new Date(base.getTime() + offsetMs);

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
  return db.user.create({ data: { email: `u${n()}@example.test`, ...over } });
}

export function mkTournament(
  over: Partial<Omit<Tournament, 'prizePool' | 'prizePerWinner'>> & { prizePool?: string } = {},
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
      status: 'RUNNING',
      ...over,
    },
  });
}

export function mkRound(tournamentId: string, over: Partial<Round> = {}): Promise<Round> {
  return db.round.create({ data: { tournamentId, index: 1, lockAt: at(2 * H), ...over } });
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

export function mkEntry(
  userId: string,
  tournamentId: string,
  over: Partial<Entry> = {},
): Promise<Entry> {
  return db.entry.create({ data: { userId, tournamentId, status: 'ALIVE', ...over } });
}

export function predict(entryId: string, matchId: string, pick: Pick, skillScore?: string) {
  return db.prediction.create({ data: { entryId, matchId, pick, skillScore: skillScore ?? null } });
}

/** Игрок с участием в турнире. */
export async function mkPlayer(
  tournamentId: string,
  userOver: Partial<User> = {},
  entryOver: Partial<Entry> = {},
) {
  const user = await mkUser(userOver);
  const entry = await mkEntry(user.id, tournamentId, entryOver);
  return { user, entry };
}

export const entryOf = (id: string) => db.entry.findUniqueOrThrow({ where: { id } });
