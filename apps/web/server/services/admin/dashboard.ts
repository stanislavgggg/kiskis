import type { ServiceDeps } from '../common';

/** 4 KPI (API_CONTRACT §6): время — `Clock.now()`, сутки — UTC. */
export async function getDashboard(deps: ServiceDeps) {
  const now = deps.clock.now();
  const dayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const dayEnd = new Date(dayStart.getTime() + 86_400_000);
  const [totalUsers, activeTournaments, todaysFixtures, pendingResults] = await Promise.all([
    deps.db.user.count(),
    deps.db.tournament.count({ where: { status: { in: ['OPEN', 'RUNNING'] } } }),
    deps.db.match.count({
      where: { startsAt: { gte: dayStart, lt: dayEnd }, status: { not: 'CANCELLED' } },
    }),
    deps.db.match.count({
      where: { startsAt: { lt: now }, status: { in: ['SCHEDULED', 'LIVE'] } },
    }),
  ]);
  return { totalUsers, activeTournaments, todaysFixtures, pendingResults };
}
