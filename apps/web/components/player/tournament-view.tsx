'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { ArrowLeft } from 'lucide-react';
import { joinResponseSchema, myEntrySchema, tournamentDetailSchema } from '@kiskis/shared';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { StatusBadge } from '@/components/ui/badge';
import { Countdown } from '@/components/brand/countdown';
import { EmptyState } from '@/components/brand/empty-state';
import { apiFetch, ApiClientError } from '@/lib/api/client';
import { useApi } from '@/lib/api/use-api';
import { useServerNow } from '@/lib/api/use-now';
import { formatDateTime } from '@/lib/format';
import { ApiErrorView, useApiErrorText } from './api-error';
import { ListSkeleton } from './list-skeleton';
import { OfflineBanner } from './offline-banner';
import { PredictionForm } from './prediction-form';
import { RoundResults } from './round-results';

export function TournamentView({ id }: { id: string }) {
  const t = useTranslations('tournament');
  const tp = useTranslations('predict');
  const ts = useTranslations('status');
  const tt = useTranslations('tournaments');
  const tc = useTranslations('common');
  const tn = useTranslations('nav');
  const apiErrorText = useApiErrorText();
  const detail = useApi(`/api/tournaments/${encodeURIComponent(id)}`, tournamentDetailSchema);
  const me = useApi(`/api/tournaments/${encodeURIComponent(id)}/me`, myEntrySchema);
  const now = useServerNow(detail.clockOffset);
  const [joining, setJoining] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);

  const reloadAll = () => {
    detail.reload();
    me.reload();
  };

  const join = async () => {
    setJoining(true);
    setJoinError(null);
    try {
      await apiFetch(`/api/tournaments/${encodeURIComponent(id)}/join`, joinResponseSchema, {
        method: 'POST',
      });
      reloadAll();
    } catch (e) {
      setJoinError(apiErrorText(e instanceof ApiClientError ? e : { code: 'UNKNOWN' }));
    } finally {
      setJoining(false);
    }
  };

  if (detail.loading && !detail.data) return <ListSkeleton rows={2} />;
  if (detail.error && !detail.data) {
    return (
      <div className="flex flex-col gap-4">
        <OfflineBanner />
        <ApiErrorView error={detail.error} title={t('loadErrorTitle')} onRetry={detail.reload} />
      </div>
    );
  }
  const tour = detail.data;
  if (!tour) return null;

  const entry = me.data;
  const notJoined = me.error?.code === 'NOT_FOUND';
  const anon = me.error?.code === 'UNAUTHENTICATED';
  const meFailed = me.error && !notJoined && !anon;
  const current = tour.currentRound
    ? tour.rounds.find((r) => r.id === tour.currentRound!.id)
    : null;
  const settled = tour.rounds
    .filter((r) => r.status === 'SETTLED')
    .sort((a, b) => b.index - a.index);

  const lockMs = current ? Date.parse(current.lockAt) : 0;
  const deadlinePassed = current ? now >= lockMs || current.status !== 'PENDING' : true;
  const canPick = entry?.status === 'ALIVE' && !!current && !deadlinePassed;
  const eliminated = entry?.status === 'ELIMINATED';

  return (
    <div className="flex flex-col gap-6" data-testid="tournament-page">
      <OfflineBanner />
      <Link
        href="/tournaments"
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft aria-hidden className="h-4 w-4" />
        {t('back')}
      </Link>

      <div className="flex flex-col gap-2">
        <h1 className="text-3xl font-extrabold" data-testid="tournament-name">
          {tour.name}
        </h1>
        <p className="text-sm text-muted-foreground">
          {tt(`sport.${tour.sport}`)} · {tt('prizePool')}:{' '}
          <span className="font-semibold text-primary">
            {tour.prizePool} {tour.asset}
          </span>
        </p>
        <p className="text-sm text-muted-foreground" data-testid="tournament-alive">
          {t('inGame', { alive: tour.aliveCount, total: tour.totalCount })}
        </p>
        <Link
          href={`/leaderboard?t=${tour.id}`}
          className="text-sm font-semibold text-primary hover:underline"
        >
          {tc('seeLeaderboard')}
        </Link>
      </div>

      {/* Статус игрока / вступление */}
      {entry ? (
        <Card
          className="flex flex-col gap-2 p-4"
          data-testid="entry-status"
          data-status={entry.status}
        >
          <div className="flex items-center justify-between">
            <span className="text-sm text-muted-foreground">{t('yourStatus')}</span>
            <StatusBadge
              status={entry.status}
              label={ts(
                entry.status === 'ALIVE'
                  ? 'alive'
                  : entry.status === 'WINNER'
                    ? 'winner'
                    : 'eliminated',
              )}
            />
          </div>
          {eliminated ? (
            <>
              <p className="text-sm font-semibold">
                {entry.eliminationReason === 'BAN'
                  ? t('eliminatedByBan')
                  : t('eliminatedInRound', { round: entry.eliminatedInRound ?? 0 })}
              </p>
              <p className="text-sm text-muted-foreground">{t('eliminatedBody')}</p>
              <Link
                href={`/leaderboard?t=${tour.id}`}
                className="text-sm font-semibold text-primary hover:underline"
              >
                {tc('seeLeaderboard')}
              </Link>
            </>
          ) : null}
          {entry.status === 'WINNER' ? (
            <>
              <p className="text-sm text-muted-foreground">{t('winnerBody')}</p>
              <Link href="/profile" className="text-sm font-semibold text-primary hover:underline">
                {tn('profile')}
              </Link>
            </>
          ) : null}
        </Card>
      ) : null}

      {!entry && !me.loading && (notJoined || anon) ? (
        <Card className="flex flex-col gap-3 p-4" data-testid="join-card">
          {tour.status === 'OPEN' ? (
            anon ? (
              <>
                <p className="text-sm">{t('signInToJoin')}</p>
                <Button asChild data-testid="join-sign-in">
                  <Link href={`/signin?callbackUrl=${encodeURIComponent(`/tournaments/${id}`)}`}>
                    {tc('signIn')}
                  </Link>
                </Button>
              </>
            ) : (
              <>
                <Button onClick={join} disabled={joining} size="lg" data-testid="join-button">
                  {joining ? t('joining') : t('join')}
                </Button>
                {joinError ? (
                  <p role="alert" data-testid="join-error" className="text-sm text-destructive">
                    {joinError}
                  </p>
                ) : null}
              </>
            )
          ) : (
            <p className="text-sm text-muted-foreground" data-testid="join-closed">
              {tour.status === 'FINISHED' ? t('tournamentFinished') : t('joinClosed')}
            </p>
          )}
        </Card>
      ) : null}
      {meFailed && me.error ? (
        <ApiErrorView error={me.error} title={t('loadErrorTitle')} onRetry={me.reload} />
      ) : null}

      {/* Текущий раунд */}
      {current ? (
        <section className="flex flex-col gap-3" data-testid="current-round">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-xl font-bold">{t('currentRound', { index: current.index })}</h2>
            <div className="flex items-center gap-2 text-sm">
              <span className="text-muted-foreground">{tt('picksCloseIn')}</span>
              <span data-testid="countdown">
                <Countdown lockAt={current.lockAt} now={now} lockedLabel={tp('deadlinePassed')} />
              </span>
            </div>
          </div>
          {current.postponedAt ? (
            <p className="text-sm text-warning" data-testid="round-postponed">
              {t('postponed')} {formatDateTime(current.lockAt)}
            </p>
          ) : null}
          {current.matches.length === 0 ? (
            <EmptyState title={t('matchesEmpty')} />
          ) : entry ? (
            <PredictionForm
              key={`${current.id}:${entry.id}:${current.lockAt}`}
              round={current}
              entry={entry}
              locked={!canPick}
              onSaved={me.reload}
            />
          ) : (
            <>
              <p className="text-sm text-muted-foreground" data-testid="spectating">
                {t('spectating')}
              </p>
              <PredictionForm round={current} entry={null} locked onSaved={reloadAll} />
            </>
          )}
        </section>
      ) : !settled.length ? (
        <EmptyState title={tt('noRound')} />
      ) : null}

      {/* Итоги раундов */}
      {settled.length > 0 ? (
        <section className="flex flex-col gap-3" data-testid="round-results">
          <h2 className="text-xl font-bold">{t('roundResults')}</h2>
          {settled.map((r) => (
            <RoundResults key={r.id} round={r} entry={entry ?? null} />
          ))}
        </section>
      ) : null}

      {tour.winners.length > 0 ? (
        <section className="flex flex-col gap-2" data-testid="winners">
          <h2 className="text-xl font-bold">{t('winnersTitle')}</h2>
          <ul className="flex flex-col gap-1">
            {tour.winners.map((w) => (
              <li key={w.userId} className="text-sm">
                {w.publicName}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
