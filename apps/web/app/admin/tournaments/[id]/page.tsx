'use client';

import { use, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { ArrowLeft, CalendarClock, ListChecks, Pencil, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { PRIZE_ASSET } from '@kiskis/shared';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { ConfirmDialog, ListSkeleton, PageHeader, StatusPill } from '@/components/admin/ui';
import { ErrorState } from '@/components/brand/error-state';
import { EmptyState } from '@/components/brand/empty-state';
import { TournamentForm, type AdminTournament } from '@/components/admin/tournament-form';
import {
  RoundLockDialog,
  RoundMatchesDialog,
  type AdminRound,
} from '@/components/admin/round-dialogs';
import { useErrorText } from '@/components/admin/use-error-text';
import { adminFetch, type Page } from '@/lib/admin/api';
import { formatUtc } from '@/lib/admin/datetime';
import { useAsync } from '@/lib/admin/use-async';

const NEXT: Record<string, 'OPEN' | 'RUNNING' | 'FINISHED' | undefined> = {
  DRAFT: 'OPEN',
  OPEN: 'RUNNING',
  RUNNING: 'FINISHED',
};

type RoundDialog =
  | { kind: 'create'; nextIndex: number }
  | { kind: 'lock'; round: AdminRound }
  | { kind: 'postpone'; round: AdminRound }
  | { kind: 'matches'; round: AdminRound };

export default function AdminTournamentPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const t = useTranslations('admin.tournaments');
  const r = useTranslations('admin.rounds');
  const c = useTranslations('common');
  const sp = useTranslations('sport');
  const st = useTranslations('status');
  const errText = useErrorText();
  const router = useRouter();
  const tour = useAsync(() => adminFetch<AdminTournament>(`/api/admin/tournaments/${id}`), [id]);
  const rounds = useAsync(
    () => adminFetch<Page<AdminRound>>(`/api/admin/tournaments/${id}/rounds`),
    [id],
  );
  const [editing, setEditing] = useState(false);
  const [dialog, setDialog] = useState<RoundDialog | null>(null);
  const [confirm, setConfirm] = useState<'status' | 'delete' | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  if (tour.error)
    return <ErrorState title={errText(tour.error)} retryLabel={c('retry')} onRetry={tour.reload} />;
  if (!tour.data) return <ListSkeleton rows={3} />;
  const x = tour.data;
  const nextStatus = NEXT[x.status];
  const roundList = rounds.data?.items ?? [];

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setErr(null);
    try {
      await fn();
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  }
  const doStatus = () =>
    run(async () => {
      await adminFetch(`/api/admin/tournaments/${id}/status`, {
        method: 'POST',
        body: { status: nextStatus },
      });
      toast.success(t('statusChanged'));
      setConfirm(null);
      tour.reload();
      rounds.reload();
    });
  const doDelete = () =>
    run(async () => {
      await adminFetch(`/api/admin/tournaments/${id}`, { method: 'DELETE' });
      toast.success(t('deleted'));
      router.push('/admin/tournaments');
    });
  const closeDialog = () => setDialog(null);
  const saved = () => {
    setDialog(null);
    rounds.reload();
  };

  return (
    <div className="flex flex-col gap-6" data-testid="admin-tournament-detail">
      <Link
        href="/admin/tournaments"
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft aria-hidden className="h-4 w-4" />
        {t('title')}
      </Link>
      <PageHeader
        title={x.name}
        testId="tournament-title"
        actions={
          <>
            <Button
              variant="outline"
              onClick={() => setEditing(true)}
              data-testid="tournament-edit"
            >
              <Pencil aria-hidden className="h-4 w-4" />
              {t('edit')}
            </Button>
            {x.status === 'DRAFT' ? (
              <Button
                variant="outline"
                onClick={() => setConfirm('delete')}
                data-testid="tournament-delete"
              >
                <Trash2 aria-hidden className="h-4 w-4" />
                {t('delete')}
              </Button>
            ) : null}
            {nextStatus ? (
              <Button onClick={() => setConfirm('status')} data-testid="tournament-transition">
                {t(`transition.${nextStatus}`)}
              </Button>
            ) : null}
          </>
        }
      />
      <Card className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4">
        <Info label={t('status')}>
          <StatusPill status={x.status} testId="tournament-status" />
        </Info>
        <Info label={t('sport')}>{sp(x.sport.toLowerCase())}</Info>
        <Info label={t('prizePool')}>
          <span className="font-mono">
            {x.prizePool} {PRIZE_ASSET}
          </span>
        </Info>
        <Info label={t('prizePerWinner')}>
          <span className="font-mono">
            {x.prizePerWinner ? `${x.prizePerWinner} ${PRIZE_ASSET}` : '—'}
          </span>
        </Info>
        <Info label={t('slug')}>
          <span className="font-mono text-xs">{x.slug}</span>
        </Info>
        <Info label={t('startAt')}>
          <span className="font-mono text-xs">{formatUtc(x.startAt)} UTC</span>
        </Info>
        <Info label={t('endAt')}>
          <span className="font-mono text-xs">{formatUtc(x.endAt)} UTC</span>
        </Info>
      </Card>

      <div className="flex items-center justify-between gap-3">
        <h2 className="text-2xl font-bold">{r('title')}</h2>
        <Button
          onClick={() =>
            setDialog({
              kind: 'create',
              nextIndex: Math.max(0, ...roundList.map((q) => q.index)) + 1,
            })
          }
          disabled={x.status === 'FINISHED'}
          data-testid="round-add"
        >
          <Plus aria-hidden className="h-4 w-4" />
          {r('add')}
        </Button>
      </div>
      {rounds.error ? (
        <ErrorState title={errText(rounds.error)} retryLabel={c('retry')} onRetry={rounds.reload} />
      ) : rounds.loading && !rounds.data ? (
        <ListSkeleton rows={2} />
      ) : roundList.length === 0 ? (
        <EmptyState title={r('emptyTitle')} body={r('emptyBody')} />
      ) : (
        <ul className="flex flex-col gap-3">
          {roundList.map((q) => (
            <li key={q.id}>
              <Card className="flex flex-col gap-3 p-4" data-testid={`round-${q.index}`}>
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-lg font-semibold">{r('roundN', { index: q.index })}</h3>
                  <StatusPill status={q.status} testId={`round-status-${q.index}`} />
                  {q.needsAdminDecision ? (
                    <Badge variant="warning" data-testid={`round-needs-decision-${q.index}`}>
                      {r('needsDecision')}
                    </Badge>
                  ) : null}
                  {q.postponedAt ? <Badge variant="info">{r('postponed')}</Badge> : null}
                </div>
                <p className="text-sm text-muted-foreground">
                  {r('lockAt')}: <span className="font-mono">{formatUtc(q.lockAt)} UTC</span> ·{' '}
                  {r('matchCount', { count: q.matchIds.length })}
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={q.status !== 'PENDING'}
                    onClick={() => setDialog({ kind: 'lock', round: q })}
                    data-testid={`round-edit-lock-${q.index}`}
                  >
                    <Pencil aria-hidden className="h-4 w-4" />
                    {r('editLock')}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={q.status !== 'PENDING'}
                    onClick={() => setDialog({ kind: 'matches', round: q })}
                    data-testid={`round-edit-matches-${q.index}`}
                  >
                    <ListChecks aria-hidden className="h-4 w-4" />
                    {r('editMatches')}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={q.status === 'SETTLED' || x.status === 'FINISHED'}
                    onClick={() => setDialog({ kind: 'postpone', round: q })}
                    data-testid={`round-postpone-${q.index}`}
                  >
                    <CalendarClock aria-hidden className="h-4 w-4" />
                    {r('postpone')}
                  </Button>
                </div>
              </Card>
            </li>
          ))}
        </ul>
      )}

      {editing ? (
        <TournamentForm
          tournament={x}
          onClose={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            tour.reload();
          }}
        />
      ) : null}
      {dialog &&
      (dialog.kind === 'create' || dialog.kind === 'lock' || dialog.kind === 'postpone') ? (
        <RoundLockDialog tournamentId={id} mode={dialog} onClose={closeDialog} onSaved={saved} />
      ) : null}
      {dialog?.kind === 'matches' ? (
        <RoundMatchesDialog
          round={dialog.round}
          sport={x.sport}
          onClose={closeDialog}
          onSaved={saved}
        />
      ) : null}
      <ConfirmDialog
        open={confirm !== null}
        onOpenChange={(o) => {
          if (!o) {
            setConfirm(null);
            setErr(null);
          }
        }}
        title={confirm === 'delete' ? t('deleteTitle') : t('transitionTitle')}
        body={
          confirm === 'delete'
            ? t('deleteConfirm')
            : nextStatus === 'FINISHED'
              ? t('finishConfirm')
              : t('transitionConfirm', { status: nextStatus ? st(nextStatus.toLowerCase()) : '' })
        }
        confirmLabel={
          confirm === 'delete'
            ? t('delete')
            : nextStatus
              ? t(`transition.${nextStatus}`)
              : c('confirm')
        }
        destructive={confirm === 'delete' || nextStatus === 'FINISHED'}
        busy={busy}
        error={err}
        onConfirm={confirm === 'delete' ? doDelete : doStatus}
        testId="tournament-confirm"
      />
    </div>
  );
}

function Info({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className="text-sm font-semibold">{children}</span>
    </div>
  );
}
