'use client';

import { useTranslations } from 'next-intl';
import { TeamLogo } from './team-logo';
import { CheckCircle2, MinusCircle, XCircle } from 'lucide-react';
import { Card } from '@/components/ui/card';
import type { MyEntry, PublicRound } from './types';

const PICK_LABEL = { HOME: '1', DRAW: 'X', AWAY: '2' } as const;

/** Итог раунда: счёт, исход матча и мой прогноз (верно / мимо). Чужие прогнозы не показываются. */
export function RoundResults({ round, entry }: { round: PublicRound; entry: MyEntry | null }) {
  const t = useTranslations('predict');
  const tt = useTranslations('tournament');
  return (
    <Card
      className="flex flex-col gap-3 p-4"
      data-testid="round-result"
      data-round-index={round.index}
    >
      <h3 className="text-base font-bold">{tt('roundLabel', { index: round.index })}</h3>
      <ul className="flex flex-col divide-y">
        {round.matches.map((m) => {
          const mine = entry?.predictions.find((p) => p.matchId === m.id) ?? null;
          const cancelled = m.status === 'CANCELLED';
          const outcome =
            !cancelled && m.winner && mine
              ? mine.pick === m.winner
                ? 'correct'
                : 'wrong'
              : 'none';
          return (
            <li
              key={m.id}
              className="flex flex-col gap-1 py-2 text-sm"
              data-testid="result-row"
              data-outcome={outcome}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="flex min-w-0 flex-1 items-center gap-2">
                  <TeamLogo name={m.home} url={m.homeLogoUrl} />
                  <span className="truncate">{m.home}</span>
                </span>
                <span className="font-mono tabular-nums" data-testid="result-score">
                  {cancelled
                    ? t('cancelled')
                    : m.homeScore !== null && m.awayScore !== null
                      ? t('finalScore', { home: m.homeScore, away: m.awayScore })
                      : '–'}
                </span>
                <span className="flex min-w-0 flex-1 items-center justify-end gap-2 text-right">
                  <span className="truncate">{m.away}</span>
                  <TeamLogo name={m.away} url={m.awayLogoUrl} />
                </span>
              </div>
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>
                  {mine ? t('yourPick', { pick: PICK_LABEL[mine.pick] }) : t('noPickClosed')}
                </span>
                {outcome === 'correct' ? (
                  <span className="flex items-center gap-1 text-success">
                    <CheckCircle2 aria-hidden className="h-3.5 w-3.5" />
                    {t('pickedCorrect')}
                  </span>
                ) : outcome === 'wrong' ? (
                  <span className="flex items-center gap-1 text-destructive">
                    <XCircle aria-hidden className="h-3.5 w-3.5" />
                    {t('pickedWrong')}
                  </span>
                ) : (
                  <MinusCircle aria-hidden className="h-3.5 w-3.5" />
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
