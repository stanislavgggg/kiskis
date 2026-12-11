'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { Badge, StatusBadge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { toast } from '@/components/ui/toast';
import { PickSelector, type Pick } from './pick-selector';
import { Countdown } from './countdown';
import { EmptyState } from './empty-state';
import { ErrorState } from './error-state';
import { KpiCard } from './kpi-card';

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-xl font-bold">{title}</h2>
      {children}
    </section>
  );
}

export function DevUiDemo({ nowIso }: { nowIso: string }) {
  const t = useTranslations();
  const [pick, setPick] = useState<Pick | null>('1');
  const [pick2, setPick2] = useState<Pick | null>(null);
  const now = new Date(nowIso).getTime();
  const labels = { home: t('predict.home'), draw: t('predict.draw'), away: t('predict.away') };

  return (
    <div className="flex flex-col gap-8">
      <h1 className="text-3xl font-extrabold">{t('dev.title')}</h1>

      <Section title={t('dev.buttons')}>
        <div className="flex flex-wrap gap-2">
          <Button>{t('dev.primary')}</Button>
          <Button variant="secondary">{t('dev.secondary')}</Button>
          <Button variant="outline">{t('dev.outline')}</Button>
          <Button variant="ghost">{t('dev.ghost')}</Button>
          <Button variant="destructive">{t('dev.destructive')}</Button>
          <Button disabled>{t('dev.disabled')}</Button>
        </div>
      </Section>

      <Section title={t('dev.badges')}>
        <div className="flex flex-wrap gap-2">
          <StatusBadge status="ALIVE" label={t('status.alive')} />
          <StatusBadge status="ELIMINATED" label={t('status.eliminated')} />
          <StatusBadge status="WINNER" label={t('status.winner')} />
          <Badge>{t('nav.rules')}</Badge>
        </div>
      </Section>

      <Section title={t('dev.inputs')}>
        <Input
          type="email"
          placeholder={t('common.emailPlaceholder')}
          aria-label={t('common.emailPlaceholder')}
        />
      </Section>

      <Section title={t('dev.picks')}>
        <PickSelector
          value={pick}
          onChange={setPick}
          allowDraw
          labels={labels}
          groupLabel={t('predict.pickLabel')}
        />
      </Section>
      <Section title={t('dev.picksNoDraw')}>
        <PickSelector
          value={pick2}
          onChange={setPick2}
          allowDraw={false}
          labels={labels}
          groupLabel={t('predict.pickLabel')}
        />
      </Section>

      <Section title={t('dev.countdown')}>
        <div className="flex flex-col gap-1">
          <Countdown
            lockAt={now + 2 * 86400_000 + 3600_000}
            now={now}
            lockedLabel={t('predict.deadlinePassed')}
          />
          <Countdown
            lockAt={now + 25 * 60_000}
            now={now}
            lockedLabel={t('predict.deadlinePassed')}
          />
          <Countdown lockAt={now + 90_000} now={now} lockedLabel={t('predict.deadlinePassed')} />
          <Countdown lockAt={now - 1000} now={now} lockedLabel={t('predict.deadlinePassed')} />
        </div>
      </Section>

      <Section title={t('dev.states')}>
        <EmptyState title={t('tournaments.emptyTitle')} body={t('tournaments.emptyBody')} />
        <ErrorState
          title={t('errors.generic')}
          body={t('errors.network')}
          retryLabel={t('common.retry')}
          onRetry={() => undefined}
        />
      </Section>

      <Section title={t('dev.kpi')}>
        <div className="grid grid-cols-2 gap-3">
          <KpiCard label={t('admin.dashboard.totalUsers')} value={1280} />
          <KpiCard label={t('admin.dashboard.activeTournaments')} value={3} />
        </div>
      </Section>

      <Section title={t('dev.table')}>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('dev.colPlayer')}</TableHead>
              <TableHead>{t('dev.colStatus')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            <TableRow>
              <TableCell>{t('dev.samplePlayer')}</TableCell>
              <TableCell>
                <StatusBadge status="ALIVE" label={t('status.alive')} />
              </TableCell>
            </TableRow>
          </TableBody>
        </Table>
      </Section>

      <Section title={t('dev.tabs')}>
        <Tabs defaultValue="a">
          <TabsList>
            <TabsTrigger value="a">{t('dev.tabOne')}</TabsTrigger>
            <TabsTrigger value="b">{t('dev.tabTwo')}</TabsTrigger>
          </TabsList>
          <TabsContent value="a">
            <Card>
              <CardHeader>
                <CardTitle>{t('dev.tabOne')}</CardTitle>
              </CardHeader>
              <CardContent>{t('tournaments.emptyBody')}</CardContent>
            </Card>
          </TabsContent>
          <TabsContent value="b">{t('dev.tabTwo')}</TabsContent>
        </Tabs>
      </Section>

      <Section title={t('dev.skeleton')}>
        <div className="flex flex-col gap-2">
          <Skeleton className="h-6 w-1/2" />
          <Skeleton className="h-20 w-full" />
        </div>
      </Section>

      <Section title={t('dev.dialog')}>
        <div className="flex flex-wrap gap-2">
          <Dialog>
            <DialogTrigger asChild>
              <Button variant="outline">{t('dev.openDialog')}</Button>
            </DialogTrigger>
            <DialogContent closeLabel={t('common.close')}>
              <DialogHeader>
                <DialogTitle>{t('dev.dialogTitle')}</DialogTitle>
                <DialogDescription>{t('dev.dialogBody')}</DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <Button>{t('common.confirm')}</Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
          <Button variant="secondary" onClick={() => toast(t('dev.toastText'))}>
            {t('dev.showToast')}
          </Button>
        </div>
      </Section>
    </div>
  );
}
