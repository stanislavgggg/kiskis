'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { tournamentListResponseSchema, type TournamentDetail } from '@kiskis/shared';
import { LiveBadge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Countdown } from '@/components/brand/countdown';
import { ErrorState } from '@/components/brand/error-state';
import { useApi } from '@/lib/api/use-api';
import { useServerNow } from '@/lib/api/use-now';

type Item = Omit<TournamentDetail, 'rounds' | 'winners'>;

function LandingCard({ item, now }: { item: Item; now: number }) {
  const t = useTranslations('landing');
  const tt = useTranslations('tournaments');
  const tp = useTranslations('predict');
  return (
    <Link
      href={`/tournaments/${item.id}`}
      data-testid="tournament-card"
      data-tournament-id={item.id}
    >
      <Card className="flex flex-col gap-4 p-4 transition-colors hover:bg-accent">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 data-testid="tournament-name" className="truncate text-lg font-bold">
              {item.name}
            </h2>
            <p data-testid="tournament-alive" className="text-sm text-muted-foreground">
              {tt(`sport.${item.sport}`)} · {t('players', { count: item.totalCount })}
            </p>
          </div>
          {item.status === 'RUNNING' ? (
            <span data-testid="tournament-status">
              <LiveBadge label={tt('statusLabel.RUNNING')} />
            </span>
          ) : null}
        </div>
        <div className="grid grid-cols-2 gap-4 border-t pt-3">
          <div>
            <p className="text-sm text-muted-foreground">{t('prizePool')}</p>
            <p data-testid="tournament-prize" className="font-semibold tabular-nums text-gold">
              {item.prizePool} {item.asset}
            </p>
          </div>
          {item.currentRound ? (
            <div>
              <p className="text-sm text-muted-foreground">{t('nextMatch')}</p>
              <Countdown
                lockAt={item.currentRound.lockAt}
                now={now}
                lockedLabel={tp('deadlinePassed')}
                className="text-base font-semibold"
              />
            </div>
          ) : null}
        </div>
      </Card>
    </Link>
  );
}

export function LandingTournaments() {
  const t = useTranslations('landing');
  const tt = useTranslations('tournaments');
  const tc = useTranslations('common');
  const { data, error, loading, reload, clockOffset } = useApi(
    '/api/tournaments',
    tournamentListResponseSchema,
  );
  const now = useServerNow(clockOffset);

  if (loading && !data) {
    return (
      <div data-testid="loading" aria-busy="true" className="grid gap-3 md:grid-cols-2">
        <Skeleton className="h-36 w-full" />
        <Skeleton className="h-36 w-full" />
      </div>
    );
  }
  if (error && !data) {
    return <ErrorState title={tt('loadErrorTitle')} retryLabel={tc('retry')} onRetry={reload} />;
  }
  const live = (data?.items ?? []).filter((i) => i.status === 'RUNNING' || i.status === 'OPEN');
  const shown = [
    ...live.filter((i) => i.status === 'RUNNING'),
    ...live.filter((i) => i.status === 'OPEN'),
  ].slice(0, 2);
  if (shown.length === 0) {
    return (
      <p data-testid="landing-empty" className="text-sm text-muted-foreground">
        {t('noTournaments')}{' '}
        <Link href="/tournaments" className="font-semibold text-primary hover:underline">
          {t('seeAll')}
        </Link>
      </p>
    );
  }
  return (
    <div className={shown.length === 2 ? 'grid gap-3 md:grid-cols-2' : 'grid gap-3'}>
      {shown.map((item) => (
        <LandingCard key={item.id} item={item} now={now} />
      ))}
    </div>
  );
}
