'use client';

import { useTranslations } from 'next-intl';
import { TeamLogo } from './team-logo';
import { CheckCircle2, MinusCircle, XCircle } from 'lucide-react';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import type { MyEntry, PublicRound } from './types';

const PICK_LABEL = { HOME: '1', DRAW: 'X', AWAY: '2' } as const;

/** Итог раунда: счёт, исход матча и мой прогноз (верно / мимо). Чужие прогнозы не показываются. */
export function RoundResults({ round, entry }: { round: PublicRound; entry: MyEntry | null }) {
  const t = useTranslations('predict');
  const tt = useTranslations('tournament');
  return (
    <section
      className="flex flex-col gap-3"
      data-testid="round-result"
      data-round-index={round.index}
    >
      <h3 className="text-xl font-bold">{tt('roundLabel', { index: round.index })}</h3>
      <Table>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead className="label-data">{t('colMatch')}</TableHead>
            <TableHead className="label-data text-center">{t('colScore')}</TableHead>
            <TableHead className="label-data">{t('colYourPick')}</TableHead>
            <TableHead className="label-data">{t('colResult')}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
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
              <TableRow key={m.id} data-testid="result-row" data-outcome={outcome}>
                <TableCell>
                  <div className="flex min-w-[12rem] flex-col gap-1">
                    <span className="flex items-center gap-2">
                      <TeamLogo name={m.home} url={m.homeLogoUrl} />
                      <span>{m.home}</span>
                    </span>
                    <span className="flex items-center gap-2">
                      <TeamLogo name={m.away} url={m.awayLogoUrl} />
                      <span>{m.away}</span>
                    </span>
                  </div>
                </TableCell>
                <TableCell className="text-center tabular-nums" data-testid="result-score">
                  {cancelled
                    ? t('cancelled')
                    : m.homeScore !== null && m.awayScore !== null
                      ? t('finalScore', { home: m.homeScore, away: m.awayScore })
                      : '–'}
                </TableCell>
                <TableCell>{mine ? PICK_LABEL[mine.pick] : t('noPickClosed')}</TableCell>
                <TableCell>
                  {outcome === 'correct' ? (
                    <span className="flex items-center gap-1 text-success">
                      <CheckCircle2 aria-hidden className="h-4 w-4" />
                      {t('pickedCorrect')}
                    </span>
                  ) : outcome === 'wrong' ? (
                    <span className="flex items-center gap-1 text-destructive">
                      <XCircle aria-hidden className="h-4 w-4" />
                      {t('pickedWrong')}
                    </span>
                  ) : (
                    <>
                      <MinusCircle aria-hidden className="h-4 w-4 text-muted-foreground" />
                      <span className="sr-only">{t('noResult')}</span>
                    </>
                  )}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </section>
  );
}
