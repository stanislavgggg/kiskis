'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { tournamentListResponseSchema, type TournamentDetail } from '@kiskis/shared';
import { LiveBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DataLabel, GridCell, GridRow, LineGrid } from '@/components/ui/grid';
import { Skeleton } from '@/components/ui/skeleton';
import { Countdown } from '@/components/brand/countdown';
import { ErrorState } from '@/components/brand/error-state';
import { useApiErrorText } from '@/components/player/api-error';
import { useApi } from '@/lib/api/use-api';
import { useServerNow } from '@/lib/api/use-now';

type Item = Omit<TournamentDetail, 'rounds' | 'winners'>;

const MAX_ROWS = 4;

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <span className="text-sm text-muted-foreground md:sr-only">{label}</span>
      {children}
    </div>
  );
}

function TournamentRow({ item, now }: { item: Item; now: number }) {
  const t = useTranslations('landing');
  const tt = useTranslations('tournaments');
  const tp = useTranslations('predict');
  const ts = useTranslations('status');
  const running = item.status === 'RUNNING';
  return (
    <GridRow
      data-testid="tournament-card"
      data-tournament-id={item.id}
      className="transition-colors hover:bg-olive"
    >
      <GridCell className="order-2 flex flex-col gap-3 md:order-none md:w-[18%] md:shrink-0 md:justify-center md:p-6">
        <DataLabel data-testid="tournament-sport">{tt(`sport.${item.sport}`)}</DataLabel>
        {running ? (
          <span data-testid="tournament-status" className="self-start">
            <LiveBadge label={ts('live')} />
          </span>
        ) : null}
      </GridCell>
      <GridCell className="order-1 flex flex-1 items-center pb-2 md:order-none md:p-6 md:pb-6">
        <h3 data-testid="tournament-name" className="text-2xl font-bold">
          {item.name}
        </h3>
      </GridCell>
      <GridCell className="grid grid-cols-2 gap-4 md:flex md:flex-[1.4] md:items-center md:gap-8 md:p-6">
        <Field label={t('playersLabel')}>
          <span data-testid="tournament-alive" className="text-lg font-semibold tabular-nums">
            {t('players', { count: item.totalCount })}
          </span>
        </Field>
        <Field label={t('prizePool')}>
          <span
            data-testid="tournament-prize"
            className="text-lg font-bold tabular-nums text-primary"
          >
            {item.prizePool} {item.asset}
          </span>
        </Field>
      </GridCell>
      <GridCell className="flex flex-col gap-3 md:w-[22%] md:shrink-0 md:justify-center md:p-6">
        {item.currentRound ? (
          <Field label={tt('picksCloseIn')}>
            <Countdown
              lockAt={item.currentRound.lockAt}
              now={now}
              lockedLabel={tp('deadlinePassed')}
              className="text-lg font-semibold"
            />
          </Field>
        ) : (
          <span className="text-sm text-muted-foreground">{tt('noRound')}</span>
        )}
        <Button asChild size="sm" className="md:hidden">
          <Link href={`/tournaments/${item.id}`}>{running ? t('view') : t('join')}</Link>
        </Button>
      </GridCell>
      <div className="hidden border-b border-r md:flex md:w-40 md:shrink-0">
        <Link
          href={`/tournaments/${item.id}`}
          className="flex w-full items-center justify-center bg-primary px-6 text-lg font-semibold text-primary-foreground transition-colors hover:bg-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-foreground"
        >
          {running ? t('view') : t('join')}
        </Link>
      </div>
    </GridRow>
  );
}

function Note({ children, testId }: { children: React.ReactNode; testId: string }) {
  return (
    <GridCell data-testid={testId} className="flex flex-col items-start gap-4 py-8 md:py-10">
      {children}
    </GridCell>
  );
}

export function LandingTournaments() {
  const t = useTranslations('landing');
  const tt = useTranslations('tournaments');
  const tc = useTranslations('common');
  const errorText = useApiErrorText();
  const { data, error, loading, reload, clockOffset } = useApi(
    '/api/tournaments',
    tournamentListResponseSchema,
  );
  const now = useServerNow(clockOffset);

  const seeAll = (
    <Link href="/tournaments" className="font-semibold text-primary hover:underline">
      {t('seeAll')}
    </Link>
  );

  let body: React.ReactNode;
  if (loading && !data) {
    body = (
      <div data-testid="loading" aria-busy="true">
        {[0, 1, 2].map((i) => (
          <GridCell key={i} className="p-0">
            <Skeleton className="h-24 w-full md:h-20" />
          </GridCell>
        ))}
      </div>
    );
  } else if (error && !data) {
    // Список турниров — только для вошедших (контракт: 401 без сессии). Гость — не сбой.
    body =
      error.code === 'UNAUTHENTICATED' ? (
        <Note testId="landing-guest">
          <p className="text-body-lg text-muted-foreground">{t('guestNote')}</p>
          <div className="flex flex-wrap gap-x-6 gap-y-2">
            <Link href="/signin" className="font-semibold text-primary hover:underline">
              {tc('signIn')}
            </Link>
            {seeAll}
          </div>
        </Note>
      ) : (
        <GridCell className="p-0">
          <ErrorState
            title={tt('loadErrorTitle')}
            body={errorText(error)}
            retryLabel={tc('retry')}
            onRetry={reload}
          />
        </GridCell>
      );
  } else {
    const items = data?.items ?? [];
    const shown = [
      ...items.filter((i) => i.status === 'RUNNING'),
      ...items.filter((i) => i.status === 'OPEN'),
    ].slice(0, MAX_ROWS);
    body =
      shown.length === 0 ? (
        <Note testId="landing-empty">
          <p className="text-body-lg text-muted-foreground">{t('noTournaments')}</p>
          {seeAll}
        </Note>
      ) : (
        <>
          {shown.map((item) => (
            <TournamentRow key={item.id} item={item} now={now} />
          ))}
          <GridCell className="py-5 md:py-6">{seeAll}</GridCell>
        </>
      );
  }

  return (
    <section data-testid="landing-tournaments" aria-labelledby="landing-live-title">
      <LineGrid className="grid-cols-1 border-t-0">
        <GridCell className="py-10 md:py-16">
          <h2 id="landing-live-title" className="text-h2">
            {t('liveTitle')}
          </h2>
        </GridCell>
        {body}
      </LineGrid>
    </section>
  );
}
