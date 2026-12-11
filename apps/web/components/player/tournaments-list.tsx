'use client';

import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { Trophy } from 'lucide-react';
import { tournamentListResponseSchema, type TournamentDetail } from '@kiskis/shared';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { Countdown } from '@/components/brand/countdown';
import { EmptyState } from '@/components/brand/empty-state';
import { useApi } from '@/lib/api/use-api';
import { useServerNow } from '@/lib/api/use-now';
import { formatDate } from '@/lib/format';
import { ApiErrorView } from './api-error';
import { ListSkeleton } from './list-skeleton';
import { OfflineBanner } from './offline-banner';

type Item = Omit<TournamentDetail, 'rounds' | 'winners'>;

const STATUS_VARIANT = {
  OPEN: 'success',
  RUNNING: 'info',
  FINISHED: 'default',
  DRAFT: 'default',
} as const;

function TournamentCard({ item, now }: { item: Item; now: number }) {
  const t = useTranslations('tournaments');
  const tp = useTranslations('predict');
  const locale = useLocale();
  return (
    <Link
      href={`/tournaments/${item.id}`}
      data-testid="tournament-card"
      data-tournament-id={item.id}
    >
      <Card className="flex flex-col gap-3 p-4 transition-colors hover:bg-accent">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="truncate text-lg font-bold">{item.name}</h2>
            <p className="text-xs text-muted-foreground">
              {t(`sport.${item.sport}`)} ·{' '}
              {t('dates', {
                start: formatDate(item.startAt, locale),
                end: formatDate(item.endAt, locale),
              })}
            </p>
          </div>
          <Badge variant={STATUS_VARIANT[item.status]} data-testid="tournament-status">
            {t(`statusLabel.${item.status}`)}
          </Badge>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <span data-testid="tournament-prize" className="font-semibold text-primary">
            <Trophy aria-hidden className="mr-1 inline h-4 w-4" />
            {t('prizePool')}: {item.prizePool} {item.asset}
          </span>
          <span data-testid="tournament-alive" className="text-muted-foreground">
            {t('players', { alive: item.aliveCount, total: item.totalCount })}
          </span>
        </div>
        {item.currentRound ? (
          <div className="flex items-center justify-between gap-2 border-t pt-3 text-sm">
            <span>{t('currentRound', { index: item.currentRound.index })}</span>
            <span className="flex items-center gap-2">
              <span className="text-muted-foreground">{t('picksCloseIn')}</span>
              <Countdown
                lockAt={item.currentRound.lockAt}
                now={now}
                lockedLabel={tp('deadlinePassed')}
              />
            </span>
          </div>
        ) : null}
      </Card>
    </Link>
  );
}

export function TournamentsList() {
  const t = useTranslations('tournaments');
  const { data, error, loading, reload, clockOffset } = useApi(
    '/api/tournaments',
    tournamentListResponseSchema,
  );
  const now = useServerNow(clockOffset);
  return (
    <div className="flex flex-col gap-4">
      <OfflineBanner />
      {loading && !data ? <ListSkeleton /> : null}
      {error && !data ? (
        <ApiErrorView error={error} title={t('loadErrorTitle')} onRetry={reload} />
      ) : null}
      {data && data.items.length === 0 ? (
        <EmptyState title={t('emptyTitle')} body={t('emptyBody')} />
      ) : null}
      {data?.items.map((item) => (
        <TournamentCard key={item.id} item={item} now={now} />
      ))}
    </div>
  );
}
