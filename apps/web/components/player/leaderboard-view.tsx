'use client';

import { useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import {
  leaderboardResponseSchema,
  tournamentListResponseSchema,
  type LeaderboardResponse,
} from '@kiskis/shared';
import { StatusBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { EmptyState } from '@/components/brand/empty-state';
import { apiFetch, ApiClientError } from '@/lib/api/client';
import { useApi } from '@/lib/api/use-api';
import { ApiErrorView } from './api-error';
import { ListSkeleton } from './list-skeleton';
import { OfflineBanner } from './offline-banner';

type Row = LeaderboardResponse['items'][number];

function Board({ tournamentId }: { tournamentId: string }) {
  const t = useTranslations('leaderboard');
  const ts = useTranslations('status');
  const [rows, setRows] = useState<Row[]>([]);
  const [counts, setCounts] = useState<{ alive: number; total: number } | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<ApiClientError | null>(null);
  const [nonce, setNonce] = useState(0);
  const [more, setMore] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    apiFetch(
      `/api/tournaments/${encodeURIComponent(tournamentId)}/leaderboard`,
      leaderboardResponseSchema,
    )
      .then(({ data }) => {
        if (cancelled) return;
        setRows(data.items);
        setCursor(data.nextCursor);
        setCounts({ alive: data.aliveCount, total: data.totalCount });
      })
      .catch((e: unknown) => {
        if (!cancelled)
          setError(e instanceof ApiClientError ? e : new ApiClientError('UNKNOWN', 0));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [tournamentId, nonce]);

  const loadMore = async () => {
    if (!cursor) return;
    setMore(true);
    try {
      const { data } = await apiFetch(
        `/api/tournaments/${encodeURIComponent(tournamentId)}/leaderboard?cursor=${encodeURIComponent(cursor)}`,
        leaderboardResponseSchema,
      );
      setRows((r) => [...r, ...data.items]);
      setCursor(data.nextCursor);
    } catch (e) {
      setError(e instanceof ApiClientError ? e : new ApiClientError('UNKNOWN', 0));
    } finally {
      setMore(false);
    }
  };

  if (loading && rows.length === 0) return <ListSkeleton rows={4} />;
  if (error && rows.length === 0) {
    return (
      <ApiErrorView
        error={error}
        title={t('loadErrorTitle')}
        onRetry={() => setNonce((n) => n + 1)}
      />
    );
  }
  if (rows.length === 0) return <EmptyState title={t('emptyTitle')} body={t('emptyBody')} />;
  return (
    <div className="flex flex-col gap-3" data-testid="leaderboard">
      {counts ? (
        <p className="text-sm text-muted-foreground" data-testid="leaderboard-counts">
          {t('stillIn', { alive: counts.alive, total: counts.total })}
        </p>
      ) : null}
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="w-10">{t('colRank')}</TableHead>
            <TableHead>{t('colPlayer')}</TableHead>
            <TableHead className="text-right">{t('colRounds')}</TableHead>
            <TableHead className="text-right">{t('colCorrect')}</TableHead>
            <TableHead className="text-right">{t('colExact')}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((r) => (
            <TableRow key={r.userId} data-testid="leaderboard-row" data-status={r.status}>
              <TableCell className="font-mono tabular-nums">{r.position}</TableCell>
              <TableCell>
                <div className="flex flex-col gap-1">
                  <span className="font-semibold" data-testid="leaderboard-name">
                    {r.publicName}
                  </span>
                  <StatusBadge
                    status={r.status}
                    label={ts(
                      r.status === 'ALIVE'
                        ? 'alive'
                        : r.status === 'WINNER'
                          ? 'winner'
                          : 'eliminated',
                    )}
                    className="w-fit"
                  />
                </div>
              </TableCell>
              <TableCell className="text-right font-mono tabular-nums">{r.roundsPassed}</TableCell>
              <TableCell className="text-right font-mono tabular-nums">{r.correctPicks}</TableCell>
              <TableCell className="text-right font-mono tabular-nums">
                {r.exactSkillScores}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {error ? <ApiErrorView error={error} title={t('loadErrorTitle')} onRetry={loadMore} /> : null}
      {cursor ? (
        <Button variant="outline" onClick={loadMore} disabled={more} data-testid="load-more">
          {t('loadMore')}
        </Button>
      ) : null}
    </div>
  );
}

/** Лидерборд турнира; турнир выбирается из списка (`?t=<id>` — прямая ссылка). */
export function LeaderboardView() {
  const t = useTranslations('leaderboard');
  const params = useSearchParams();
  const list = useApi('/api/tournaments', tournamentListResponseSchema);
  const [selected, setSelected] = useState<string | null>(params.get('t'));

  const items = list.data?.items ?? [];
  const effective =
    selected ?? (items.find((i) => i.status !== 'FINISHED') ?? items[0])?.id ?? null;

  return (
    <div className="flex flex-col gap-4">
      <OfflineBanner />
      {list.loading && !list.data ? <ListSkeleton rows={2} /> : null}
      {list.error && !list.data ? (
        <ApiErrorView error={list.error} title={t('loadErrorTitle')} onRetry={list.reload} />
      ) : null}
      {list.data && items.length === 0 ? (
        <EmptyState title={t('noTournamentsTitle')} body={t('emptyBody')} />
      ) : null}
      {items.length > 0 ? (
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-muted-foreground">{t('tournament')}</span>
          <select
            data-testid="tournament-select"
            value={effective ?? ''}
            onChange={(e) => setSelected(e.target.value)}
            className="min-h-touch rounded-lg border border-input bg-card px-3 text-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {items.map((i) => (
              <option key={i.id} value={i.id}>
                {i.name}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      {effective ? <Board key={effective} tournamentId={effective} /> : null}
    </div>
  );
}
