interface CandidateMatch {
  id: string;
  status: string;
  startsAt: string;
}

/**
 * Список для выбора состава раунда: матчи, уже стоящие в раунде (`own`), — в любом статусе
 * (чтобы их можно было снять), свободные (`free`) — только SCHEDULED/LIVE. Дубли убираются, порядок по `startsAt`.
 */
export function buildRoundCandidates<T extends CandidateMatch>(own: T[], free: T[]): T[] {
  const map = new Map<string, T>();
  for (const m of free) if (m.status === 'SCHEDULED' || m.status === 'LIVE') map.set(m.id, m);
  for (const m of own) map.set(m.id, m);
  return [...map.values()].sort((a, b) => a.startsAt.localeCompare(b.startsAt));
}
