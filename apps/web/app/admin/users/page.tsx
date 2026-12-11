'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import type { z } from 'zod';
import type { adminUserSchema } from '@kiskis/shared';
import { Button } from '@/components/ui/button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { ConfirmDialog, ListState, LoadMore, PageHeader, StatusPill } from '@/components/admin/ui';
import { useErrorText } from '@/components/admin/use-error-text';
import { adminFetch } from '@/lib/admin/api';
import { usePaged } from '@/lib/admin/use-paged';

type AdminUser = z.infer<typeof adminUserSchema>;

export default function AdminUsersPage() {
  const t = useTranslations('admin.users');
  const errText = useErrorText();
  const list = usePaged<AdminUser>('/api/admin/users', {});
  const [target, setTarget] = useState<{ user: AdminUser; ban: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function confirm() {
    if (!target) return;
    setBusy(true);
    setErr(null);
    try {
      await adminFetch(`/api/admin/users/${target.user.id}/${target.ban ? 'ban' : 'unban'}`, {
        method: 'POST',
      });
      toast.success(target.ban ? t('banned') : t('unbanned'));
      setTarget(null);
      list.reload();
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-6" data-testid="admin-users">
      <PageHeader title={t('title')} />
      <ListState
        loading={list.loading}
        error={list.error}
        empty={list.items.length === 0}
        emptyTitle={t('emptyTitle')}
        emptyBody={t('emptyBody')}
        onRetry={list.reload}
        testId="users"
      >
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('email')}</TableHead>
              <TableHead>{t('displayName')}</TableHead>
              <TableHead>{t('wallet')}</TableHead>
              <TableHead>{t('lastIp')}</TableHead>
              <TableHead>{t('deviceHash')}</TableHead>
              <TableHead>{t('flags')}</TableHead>
              <TableHead>{t('actions')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {list.items.map((u) => (
              <TableRow key={u.id} data-testid={`user-row-${u.id}`}>
                <TableCell>{u.email ?? '—'}</TableCell>
                <TableCell>{u.displayName ?? '—'}</TableCell>
                <TableCell className="max-w-[12rem] truncate font-mono text-xs">
                  {u.walletAddress ?? '—'}
                </TableCell>
                <TableCell className="font-mono text-xs">{u.lastIp ?? '—'}</TableCell>
                <TableCell className="max-w-[8rem] truncate font-mono text-xs">
                  {u.deviceHash ?? '—'}
                </TableCell>
                <TableCell>
                  <div className="flex flex-wrap gap-1">
                    {u.multiAccountFlag ? (
                      <span title={t('multiAccountHint')} data-testid={`user-multi-${u.id}`}>
                        <StatusPill status="MULTI" />
                      </span>
                    ) : null}
                    {u.isBanned ? (
                      <StatusPill status="BANNED" testId={`user-banned-${u.id}`} />
                    ) : null}
                    {!u.multiAccountFlag && !u.isBanned ? '—' : null}
                  </div>
                </TableCell>
                <TableCell>
                  <Button
                    size="sm"
                    variant={u.isBanned ? 'outline' : 'destructive'}
                    onClick={() => setTarget({ user: u, ban: !u.isBanned })}
                    data-testid={`user-${u.isBanned ? 'unban' : 'ban'}-${u.id}`}
                  >
                    {u.isBanned ? t('unban') : t('ban')}
                  </Button>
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
        title={target?.ban ? t('banTitle') : t('unbanTitle')}
        body={target?.ban ? t('banConfirm') : t('unbanConfirm')}
        confirmLabel={target?.ban ? t('ban') : t('unban')}
        destructive={target?.ban}
        busy={busy}
        error={err}
        onConfirm={confirm}
        testId="user-confirm"
      />
    </div>
  );
}
