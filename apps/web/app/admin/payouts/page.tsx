'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import type { z } from 'zod';
import type { adminPayoutSchema } from '@kiskis/shared';
import { Button } from '@/components/ui/button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  ConfirmDialog,
  ListState,
  LoadMore,
  PageHeader,
  Select,
  StatusPill,
} from '@/components/admin/ui';
import { useErrorText } from '@/components/admin/use-error-text';
import { adminFetch } from '@/lib/admin/api';
import { formatUtc } from '@/lib/admin/datetime';
import { usePaged } from '@/lib/admin/use-paged';

type Payout = z.infer<typeof adminPayoutSchema>;

export default function AdminPayoutsPage() {
  const t = useTranslations('admin.payouts');
  const s = useTranslations('status');
  const errText = useErrorText();
  const [status, setStatus] = useState('PENDING');
  const list = usePaged<Payout>('/api/admin/payouts', { status });
  const [target, setTarget] = useState<Payout | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function confirm() {
    if (!target) return;
    setBusy(true);
    setErr(null);
    try {
      await adminFetch(`/api/admin/payouts/${target.id}/mark-paid`, { method: 'POST' });
      toast.success(t('markedPaid'));
      setTarget(null);
      list.reload();
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-6" data-testid="admin-payouts">
      <PageHeader title={t('title')} />
      <p className="text-sm text-muted-foreground">{t('manualNote')}</p>
      <div className="max-w-xs">
        <Select
          aria-label={t('status')}
          value={status}
          onChange={(e) => setStatus(e.target.value)}
          data-testid="payouts-filter-status"
        >
          <option value="PENDING">{s('pending')}</option>
          <option value="PAID">{s('paid')}</option>
          <option value="">{t('all')}</option>
        </Select>
      </div>
      <ListState
        loading={list.loading}
        error={list.error}
        empty={list.items.length === 0}
        emptyTitle={t('emptyTitle')}
        emptyBody={t('emptyBody')}
        onRetry={list.reload}
        testId="payouts"
      >
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('email')}</TableHead>
              <TableHead>{t('wallet')}</TableHead>
              <TableHead>{t('amount')}</TableHead>
              <TableHead>{t('status')}</TableHead>
              <TableHead>{t('paidAt')}</TableHead>
              <TableHead>{t('actions')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {list.items.map((p) => (
              <TableRow key={p.id} data-testid={`payout-row-${p.id}`}>
                <TableCell>
                  {p.email ?? '—'}
                  {p.displayName ? (
                    <span className="block text-xs text-muted-foreground">{p.displayName}</span>
                  ) : null}
                </TableCell>
                <TableCell className="max-w-[14rem] truncate font-mono text-xs">
                  {p.walletAddress}
                </TableCell>
                <TableCell className="font-mono tabular-nums">
                  {p.amount} {p.asset}
                </TableCell>
                <TableCell>
                  <div className="flex flex-wrap gap-1">
                    <StatusPill status={p.status} />
                    {p.isBanned ? <StatusPill status="BANNED" /> : null}
                  </div>
                </TableCell>
                <TableCell className="font-mono text-xs">{formatUtc(p.paidAt)}</TableCell>
                <TableCell>
                  {p.status === 'PENDING' ? (
                    <Button
                      size="sm"
                      onClick={() => setTarget(p)}
                      disabled={p.isBanned}
                      title={p.isBanned ? t('bannedBlock') : undefined}
                      data-testid={`payout-mark-paid-${p.id}`}
                    >
                      {t('markPaid')}
                    </Button>
                  ) : null}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <LoadMore hasMore={list.hasMore} loading={list.loadingMore} onClick={list.loadMore} />
      </ListState>
      <ConfirmDialog
        open={target !== null}
        onOpenChange={(o) => {
          if (!o) {
            setTarget(null);
            setErr(null);
          }
        }}
        title={t('markPaidTitle')}
        body={
          target
            ? t('markPaidConfirm', {
                amount: target.amount,
                asset: target.asset,
                wallet: target.walletAddress,
              })
            : ''
        }
        confirmLabel={t('markPaid')}
        busy={busy}
        error={err}
        onConfirm={confirm}
        testId="payout-confirm"
      />
    </div>
  );
}
