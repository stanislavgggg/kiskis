'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Download, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import {
  ConfirmDialog,
  Field,
  ListState,
  LoadMore,
  PageHeader,
  Select,
  StatusPill,
} from '@/components/admin/ui';
import {
  MatchFormDialog,
  MatchImportDialog,
  MatchOverrideDialog,
  type AdminMatch,
} from '@/components/admin/match-dialogs';
import { useErrorText } from '@/components/admin/use-error-text';
import { adminFetch } from '@/lib/admin/api';
import { formatUtc } from '@/lib/admin/datetime';
import { usePaged } from '@/lib/admin/use-paged';

type Dialog =
  | { kind: 'form'; match: AdminMatch | null }
  | { kind: 'import' }
  | { kind: 'override'; match: AdminMatch };

export default function AdminMatchesPage() {
  const t = useTranslations('admin.matches');
  const sp = useTranslations('sport');
  const errText = useErrorText();
  const [date, setDate] = useState('');
  const [sport, setSport] = useState('');
  const [league, setLeague] = useState('');
  const [source, setSource] = useState('');
  const [status, setStatus] = useState('');
  const [assignment, setAssignment] = useState('');
  const list = usePaged<AdminMatch>('/api/admin/matches', {
    date,
    sport,
    league: league.trim(),
    source,
    status,
    unassigned: assignment === 'unassigned' ? 'true' : undefined,
  });
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [cancelTarget, setCancelTarget] = useState<AdminMatch | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const saved = () => {
    setDialog(null);
    list.reload();
  };

  async function cancel() {
    if (!cancelTarget) return;
    setBusy(true);
    setErr(null);
    try {
      await adminFetch(`/api/admin/matches/${cancelTarget.id}/cancel`, { method: 'POST' });
      toast.success(t('cancelled'));
      setCancelTarget(null);
      list.reload();
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-6" data-testid="admin-matches">
      <PageHeader
        title={t('title')}
        actions={
          <>
            <Button
              variant="outline"
              onClick={() => setDialog({ kind: 'import' })}
              data-testid="match-import-open"
            >
              <Download aria-hidden className="h-4 w-4" />
              {t('import')}
            </Button>
            <Button
              onClick={() => setDialog({ kind: 'form', match: null })}
              data-testid="match-new"
            >
              <Plus aria-hidden className="h-4 w-4" />
              {t('newManual')}
            </Button>
          </>
        }
      />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <Field label={t('date')} hint={t('utcDay')}>
          {(p) => (
            <Input
              {...p}
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              data-testid="matches-filter-date"
            />
          )}
        </Field>
        <Field label={t('sport')}>
          {(p) => (
            <Select
              {...p}
              value={sport}
              onChange={(e) => setSport(e.target.value)}
              data-testid="matches-filter-sport"
            >
              <option value="">{t('any')}</option>
              <option value="FOOTBALL">{sp('football')}</option>
              <option value="BASKETBALL">{sp('basketball')}</option>
            </Select>
          )}
        </Field>
        <Field label={t('league')}>
          {(p) => (
            <Input
              {...p}
              value={league}
              maxLength={120}
              onChange={(e) => setLeague(e.target.value)}
              data-testid="matches-filter-league"
            />
          )}
        </Field>
        <Field label={t('source')}>
          {(p) => (
            <Select
              {...p}
              value={source}
              onChange={(e) => setSource(e.target.value)}
              data-testid="matches-filter-source"
            >
              <option value="">{t('any')}</option>
              <option value="API">{t('sourceApi')}</option>
              <option value="MANUAL">{t('sourceManual')}</option>
            </Select>
          )}
        </Field>
        <Field label={t('status')}>
          {(p) => (
            <Select
              {...p}
              value={status}
              onChange={(e) => setStatus(e.target.value)}
              data-testid="matches-filter-status"
            >
              <option value="">{t('any')}</option>
              <option value="SCHEDULED">{t('statusScheduled')}</option>
              <option value="LIVE">{t('statusLive')}</option>
              <option value="FINISHED">{t('statusFinished')}</option>
              <option value="CANCELLED">{t('statusCancelled')}</option>
            </Select>
          )}
        </Field>
        <Field label={t('round')}>
          {(p) => (
            <Select
              {...p}
              value={assignment}
              onChange={(e) => setAssignment(e.target.value)}
              data-testid="matches-filter-round"
            >
              <option value="">{t('any')}</option>
              <option value="unassigned">{t('unassigned')}</option>
            </Select>
          )}
        </Field>
      </div>
      <ListState
        loading={list.loading}
        error={list.error}
        empty={list.items.length === 0}
        emptyTitle={t('emptyTitle')}
        emptyBody={t('emptyBody')}
        onRetry={list.reload}
        testId="matches"
      >
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('startsAt')}</TableHead>
              <TableHead>{t('match')}</TableHead>
              <TableHead>{t('league')}</TableHead>
              <TableHead>{t('source')}</TableHead>
              <TableHead>{t('status')}</TableHead>
              <TableHead>{t('result')}</TableHead>
              <TableHead>{t('actions')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {list.items.map((m) => (
              <TableRow key={m.id} data-testid={`match-row-${m.id}`}>
                <TableCell className="whitespace-nowrap font-mono text-xs">
                  {formatUtc(m.startsAt)}
                </TableCell>
                <TableCell>
                  <span className="font-semibold">
                    {m.home} — {m.away}
                  </span>
                  <span className="block text-xs text-muted-foreground">
                    {sp(m.sport.toLowerCase())}
                  </span>
                </TableCell>
                <TableCell>{m.league}</TableCell>
                <TableCell>
                  <Badge variant="outline">
                    {m.source === 'API' ? t('sourceApi') : t('sourceManual')}
                  </Badge>
                  {m.roundId ? null : (
                    <span className="mt-1 block text-xs text-muted-foreground">
                      {t('unassigned')}
                    </span>
                  )}
                </TableCell>
                <TableCell>
                  <StatusPill status={m.status} />
                  {m.overriddenAt ? (
                    <span className="mt-1 block text-xs text-warning">{t('overridden')}</span>
                  ) : null}
                </TableCell>
                <TableCell className="font-mono tabular-nums">
                  {m.status === 'FINISHED'
                    ? `${m.homeScore ?? '–'}:${m.awayScore ?? '–'} (${m.winner === 'HOME' ? '1' : m.winner === 'AWAY' ? '2' : 'X'})`
                    : '—'}
                </TableCell>
                <TableCell>
                  <div className="flex flex-wrap gap-1">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setDialog({ kind: 'form', match: m })}
                      data-testid={`match-edit-${m.id}`}
                    >
                      {t('edit')}
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setDialog({ kind: 'override', match: m })}
                      data-testid={`match-override-${m.id}`}
                    >
                      {t('override')}
                    </Button>
                    <Button
                      size="sm"
                      variant="destructive"
                      disabled={m.status === 'CANCELLED'}
                      onClick={() => setCancelTarget(m)}
                      data-testid={`match-cancel-${m.id}`}
                    >
                      {t('cancel')}
                    </Button>
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <LoadMore hasMore={list.hasMore} loading={list.loadingMore} onClick={list.loadMore} />
      </ListState>

      {dialog?.kind === 'form' ? (
        <MatchFormDialog match={dialog.match} onClose={() => setDialog(null)} onSaved={saved} />
      ) : null}
      {dialog?.kind === 'import' ? (
        <MatchImportDialog onClose={() => setDialog(null)} onDone={list.reload} />
      ) : null}
      {dialog?.kind === 'override' ? (
        <MatchOverrideDialog match={dialog.match} onClose={() => setDialog(null)} onSaved={saved} />
      ) : null}
      <ConfirmDialog
        open={cancelTarget !== null}
        onOpenChange={(o) => {
          if (!o) {
            setCancelTarget(null);
            setErr(null);
          }
        }}
        title={t('cancelTitle')}
        body={t('cancelConfirm')}
        confirmLabel={t('cancel')}
        destructive
        busy={busy}
        error={err}
        onConfirm={cancel}
        testId="match-cancel-confirm"
      />
    </div>
  );
}
