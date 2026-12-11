import type { Pick as ApiPick, Sport } from '@kiskis/shared';

export type UiPick = '1' | 'X' | '2';
export interface PickRow {
  pick: UiPick | null;
  home: string;
  away: string;
}
export interface PickableMatch {
  id: string;
  sport: Sport;
  status: 'SCHEDULED' | 'LIVE' | 'FINISHED' | 'CANCELLED';
}

export const TO_API: Record<UiPick, ApiPick> = { '1': 'HOME', X: 'DRAW', '2': 'AWAY' };

/** Матч открыт для прогноза (API_CONTRACT §3: CANCELLED/FINISHED → 422 MATCH_NOT_PREDICTABLE на весь запрос). */
export const isPredictable = (m: Pick<PickableMatch, 'status'>) =>
  m.status === 'SCHEDULED' || m.status === 'LIVE';

/** Тело PUT: только открытые матчи с выбранным исходом; закрытые/отменённые в запрос не попадают. */
export function buildPredictionItems(matches: PickableMatch[], rows: Record<string, PickRow>) {
  const items: { matchId: string; pick: ApiPick; skillScore?: string }[] = [];
  for (const m of matches) {
    const r = rows[m.id];
    if (!r?.pick || !isPredictable(m)) continue;
    items.push({
      matchId: m.id,
      pick: TO_API[r.pick],
      ...(r.home !== '' ? { skillScore: `${r.home}-${r.away}` } : {}),
    });
  }
  return items;
}
