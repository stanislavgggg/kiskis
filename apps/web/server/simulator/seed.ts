import { FakeSportsProvider } from '@kiskis/engine';
import type { Prisma } from '@kiskis/db';
import { ApiError } from '@kiskis/shared';
import type { Deps, SimulatorControl } from '../deps';

export const SEED_NOW = '2027-03-10T12:00:00.000Z';
const H = 3_600_000;
const D = 24 * H;

export interface SeedResult {
  now: string;
  ids: Record<string, Record<string, string>>;
}

/**
 * Фиксированный детерминированный набор (API_CONTRACT §7). Все даты — относительно `now`;
 * id фиксированы (`seed-…`), поэтому два прогона дают идентичное состояние. ADMIN-пользователи сохраняются.
 */
export async function seed(
  deps: Deps,
  sim: SimulatorControl,
  nowIso: string = SEED_NOW,
): Promise<SeedResult> {
  const provider = deps.getProvider();
  if (!(provider instanceof FakeSportsProvider)) throw new ApiError('NOT_FOUND', 'Not found');

  const now = new Date(nowIso);
  const at = (ms: number) => new Date(now.getTime() + ms);

  const ids = {
    users: {} as Record<string, string>,
    tournaments: {} as Record<string, string>,
    rounds: {} as Record<string, string>,
    matches: {} as Record<string, string>,
    links: {} as Record<string, string>,
    payouts: {} as Record<string, string>,
    competitions: {} as Record<string, string>,
  };
  const id = (group: keyof typeof ids, key: string) => (ids[group][key] = `seed-${group}-${key}`);

  await deps.db.$transaction(
    async (tx) => {
      await clearGameData(tx);

      const link = await tx.trackingLink.create({
        data: {
          id: id('links', 'seed'),
          campaign: 'Seed',
          code: 'SEED1',
          clicks: 1,
          registrations: 1,
          qualifiedCount: 1,
          createdAt: at(-3 * D),
        },
      });
      await tx.trackingClick.create({
        data: { trackingLinkId: link.id, visitorHash: 'seed-visitor-1', createdAt: at(-2 * D) },
      });

      const user = (
        key: string,
        data: Prisma.UserUncheckedCreateInput extends infer U ? Partial<U> : never,
      ) =>
        tx.user.create({
          data: {
            id: id('users', key),
            email: `seed-${key}@example.test`,
            createdAt: at(-2 * D),
            ...data,
          } as Prisma.UserUncheckedCreateInput,
        });
      await user('p1', {
        displayName: 'SeedAlpha',
        displayNameKey: 'seedalpha',
        trackingLinkId: link.id,
        qualifiedAt: at(-17 * H),
      });
      await user('p2', { qualifiedAt: at(-17 * H) });
      await user('p3', { deviceHash: 'seed-device-shared' });
      await user('p4', { deviceHash: 'seed-device-shared' });
      await user('p5', { lastIp: '203.0.113.7' });
      await user('p6', { lastIp: '203.0.113.7' });
      const WALLET = '0x00000000000000000000000000000000000000a7';
      await user('p7', {
        displayName: 'SeedWinner',
        displayNameKey: 'seedwinner',
        walletAddress: WALLET,
      });
      await user('p8', { email: null });
      await tx.account.create({
        data: {
          userId: ids.users.p8!,
          type: 'credentials',
          provider: 'telegram',
          providerAccountId: '900000008',
        },
      });

      const tournament = (
        key: string,
        data: Omit<Prisma.TournamentUncheckedCreateInput, 'id' | 'slug' | 'name'> & {
          name: string;
        },
      ) =>
        tx.tournament.create({
          data: {
            id: id('tournaments', key),
            slug: `seed-${key.toLowerCase()}`,
            createdAt: at(-8 * D),
            ...data,
          },
        });
      const round = (
        key: string,
        tournamentId: string,
        index: number,
        lockAt: Date,
        status: 'PENDING' | 'SETTLED',
      ) =>
        tx.round.create({
          data: { id: id('rounds', key), tournamentId, index, lockAt, status },
        });
      const match = (
        key: string,
        data: Partial<Prisma.MatchUncheckedCreateInput> & { startsAt: Date },
      ) =>
        tx.match.create({
          data: {
            id: id('matches', key),
            source: 'MANUAL',
            sport: 'FOOTBALL',
            league: 'Seed League',
            home: `${key} Home`,
            away: `${key} Away`,
            ...data,
          },
        });

      await tournament('tDraft', {
        name: 'Seed Draft',
        sport: 'FOOTBALL',
        prizePool: '100.00',
        startAt: at(7 * D),
        endAt: at(30 * D),
        status: 'DRAFT',
      });

      const tOpen = await tournament('tOpen', {
        name: 'Seed Open',
        sport: 'FOOTBALL',
        prizePool: '100.00',
        startAt: at(1 * D),
        endAt: at(30 * D),
        status: 'OPEN',
      });
      const tOpenR1 = await round('tOpenR1', tOpen.id, 1, at(1 * D), 'PENDING');
      await match('tOpenM1', { roundId: tOpenR1.id, startsAt: at(1 * D + 6 * H) });

      const tBasket = await tournament('tOpenBasket', {
        name: 'Seed Basket',
        sport: 'BASKETBALL',
        prizePool: '100.00',
        startAt: at(4 * H),
        endAt: at(30 * D),
        status: 'OPEN',
      });
      const tBasketR1 = await round('tBasketR1', tBasket.id, 1, at(4 * H), 'PENDING');
      await match('basket1', { roundId: tBasketR1.id, sport: 'BASKETBALL', startsAt: at(5 * H) });

      const tRun = await tournament('tRunning', {
        name: 'Seed Running',
        sport: 'FOOTBALL',
        prizePool: '50.00',
        startAt: at(-2 * D),
        endAt: at(30 * D),
        status: 'RUNNING',
      });
      const tRunR1 = await round('tRunR1', tRun.id, 1, at(-20 * H), 'SETTLED');
      const r1m1 = await match('r1m1', {
        roundId: tRunR1.id,
        startsAt: at(-18 * H),
        status: 'FINISHED',
        winner: 'HOME',
        homeScore: 2,
        awayScore: 0,
      });
      const r1m2 = await match('r1m2', {
        roundId: tRunR1.id,
        startsAt: at(-18 * H),
        status: 'FINISHED',
        winner: 'AWAY',
        homeScore: 0,
        awayScore: 1,
      });
      const tRunR2 = await round('tRunR2', tRun.id, 2, at(2 * H), 'PENDING');
      await match('r2m1', { roundId: tRunR2.id, startsAt: at(3 * H) });
      await match('r2m2', { roundId: tRunR2.id, startsAt: at(3 * H) });

      for (const key of ['p1', 'p2']) {
        const entry = await tx.entry.create({
          data: {
            id: `seed-entries-${key}-tRunning`,
            userId: ids.users[key]!,
            tournamentId: tRun.id,
            createdAt: at(-1 * D),
          },
        });
        await tx.prediction.createMany({
          data: [
            {
              entryId: entry.id,
              matchId: r1m1.id,
              pick: 'HOME',
              createdAt: at(-1 * D),
              updatedAt: at(-1 * D),
            },
            {
              entryId: entry.id,
              matchId: r1m2.id,
              pick: 'AWAY',
              createdAt: at(-1 * D),
              updatedAt: at(-1 * D),
            },
          ],
        });
      }

      const tFin = await tournament('tFinished', {
        name: 'Seed Finished',
        sport: 'FOOTBALL',
        prizePool: '100.01',
        prizePerWinner: '50.00',
        startAt: at(-7 * D),
        endAt: at(-4 * D),
        status: 'FINISHED',
      });
      const tFinR1 = await round('tFinR1', tFin.id, 1, at(-5 * D - 4 * H), 'SETTLED');
      const finMatch = await match('tFinM1', {
        roundId: tFinR1.id,
        startsAt: at(-5 * D),
        status: 'FINISHED',
        winner: 'HOME',
        homeScore: 1,
        awayScore: 0,
      });
      for (const key of ['p7', 'p8']) {
        // Оба выбыли в последнем раунде (неверный прогноз), без точных skillScore → равный тайбрейк, делят приз.
        const entry = await tx.entry.create({
          data: {
            id: `seed-entries-${key}-tFinished`,
            userId: ids.users[key]!,
            tournamentId: tFin.id,
            status: 'WINNER',
            createdAt: at(-6 * D),
          },
        });
        await tx.prediction.create({
          data: {
            entryId: entry.id,
            matchId: finMatch.id,
            pick: 'AWAY',
            createdAt: at(-6 * D),
            updatedAt: at(-6 * D),
          },
        });
      }
      await tx.payout.create({
        data: {
          id: id('payouts', 'p7'),
          userId: ids.users.p7!,
          tournamentId: tFin.id,
          walletAddress: WALLET,
          amount: '50.00',
          status: 'PENDING',
          createdAt: at(-4 * D),
        },
      });

      await match('pendingToday', { startsAt: at(-1 * H) });
      await match('liveToday', { startsAt: at(-30 * 60_000), status: 'LIVE' });
      await match('pendingYesterday', { startsAt: at(-20 * H) });
      await match('cancelledToday', { startsAt: at(6 * H), status: 'CANCELLED' });
      // GGG-117: соревнования (tracked) и привязка fake1 к `competitions.epl` со снимком провайдера = матч.
      const competition = (
        key: string,
        data: Omit<Prisma.CompetitionUncheckedCreateInput, 'id' | 'provider' | 'isTracked'>,
      ) =>
        tx.competition.create({
          data: {
            id: id('competitions', key),
            provider: 'fake',
            isTracked: true,
            lastSyncedAt: null,
            createdAt: at(-8 * D),
            updatedAt: at(-8 * D),
            ...data,
          },
        });
      const epl = await competition('epl', SEED_COMPETITIONS[0]!);
      await competition('ucl', SEED_COMPETITIONS[1]!);
      await competition('nba', SEED_COMPETITIONS[2]!);
      await match('fake1', {
        source: 'API',
        provider: 'fake',
        externalId: 'fake-1',
        league: 'Fake League',
        home: 'Fake Home',
        away: 'Fake Away',
        startsAt: at(1 * D),
        competitionId: epl.id,
        season: '2026',
        stage: 'Regular Season - 28',
        venue: 'Seed Arena',
        providerStatus: 'SCHEDULED',
        providerStartsAt: at(1 * D),
        providerSyncedAt: now,
      });
    },
    { timeout: 60_000 },
  );

  // Fake-провайдер (Redis) и время — после успешной транзакции.
  await provider.clear();
  for (const c of SEED_COMPETITIONS)
    await provider.setCompetition(c.externalId, {
      sport: c.sport,
      type: c.type,
      name: c.name,
      country: c.country ?? undefined,
      currentSeason: c.currentSeason!,
    });
  await provider.setCompetition('fake-cup2', {
    sport: 'FOOTBALL',
    type: 'CUP',
    name: 'Seed National Cup',
    country: 'England',
    currentSeason: '2026',
  });
  const fx = (
    externalId: string,
    competitionExternalId: string,
    startsAt: Date,
    over: Partial<Parameters<FakeSportsProvider['setFixture']>[1]> = {},
  ) => {
    const comp = SEED_COMPETITIONS.find((c) => c.externalId === competitionExternalId);
    return provider.setFixture(externalId, {
      sport: comp?.sport ?? 'FOOTBALL',
      league: comp?.name ?? 'Seed National Cup',
      home: `${externalId} Home`,
      away: `${externalId} Away`,
      startsAt: startsAt.toISOString(),
      status: 'SCHEDULED',
      competitionExternalId,
      season: comp?.currentSeason ?? '2026',
      ...over,
    });
  };
  await fx('fake-1', 'fake-epl', at(1 * D), {
    league: 'Fake League',
    home: 'Fake Home',
    away: 'Fake Away',
    stage: 'Regular Season - 28',
    venue: 'Seed Arena',
  });
  await fx('fake-epl-2', 'fake-epl', at(-3 * D), {
    status: 'FINISHED',
    winner: 'HOME',
    homeScore: 2,
    awayScore: 1,
    stage: 'Regular Season - 27',
  });
  await fx('fake-epl-3', 'fake-epl', at(10 * D), { stage: 'Regular Season - 29' });
  await fx('fake-epl-old', 'fake-epl', at(-10 * D), {
    status: 'FINISHED',
    winner: 'HOME',
    homeScore: 1,
    awayScore: 0,
  });
  await fx('fake-epl-far', 'fake-epl', at(40 * D));
  await fx('fake-ucl-1', 'fake-ucl', at(5 * D), { stage: 'Quarter-finals', venue: 'Seed Dome' });
  await fx('fake-nba-1', 'fake-nba', at(1 * D + 2 * H));
  await fx('fake-cup2-1', 'fake-cup2', at(2 * D));
  await sim.setNow(now);
  return { now: now.toISOString(), ids };
}

/** Соревнования seed (GGG-117, API_CONTRACT §7): ключи `competitions.epl|ucl|nba`. */
const SEED_COMPETITIONS = [
  {
    externalId: 'fake-epl',
    sport: 'FOOTBALL',
    type: 'LEAGUE',
    name: 'Seed Premier',
    country: 'England',
    currentSeason: '2026',
  },
  {
    externalId: 'fake-ucl',
    sport: 'FOOTBALL',
    type: 'CUP',
    name: 'Seed Champions Cup',
    country: 'World',
    currentSeason: '2026',
  },
  {
    externalId: 'fake-nba',
    sport: 'BASKETBALL',
    type: 'LEAGUE',
    name: 'Seed Hoops League',
    country: 'USA',
    currentSeason: '2026-2027',
  },
] as const satisfies readonly Omit<Prisma.CompetitionUncheckedCreateInput, 'provider'>[];

/** Удаляет игровые данные и всех PLAYER; ADMIN и журнал аудита остаются. */
async function clearGameData(tx: Prisma.TransactionClient): Promise<void> {
  await tx.prediction.deleteMany();
  await tx.payout.deleteMany();
  await tx.entry.deleteMany();
  await tx.match.deleteMany(); // MatchSyncLog — каскадом
  await tx.competition.deleteMany();
  await tx.providerUsage.deleteMany();
  await tx.round.deleteMany();
  await tx.tournament.deleteMany();
  await tx.trackingClick.deleteMany();
  await tx.trackingLink.deleteMany();
  await tx.user.deleteMany({ where: { role: 'PLAYER' } }); // Account/Session — каскадом
}
