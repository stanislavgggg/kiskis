'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Copy, Pencil, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import type { z } from 'zod';
import {
  adminTrackingLinkCreateSchema,
  adminTrackingLinkPatchSchema,
  type adminTrackingLinkSchema,
} from '@kiskis/shared';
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
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { ConfirmDialog, Field, ListState, LoadMore, PageHeader } from '@/components/admin/ui';
import { useErrorText } from '@/components/admin/use-error-text';
import { adminFetch } from '@/lib/admin/api';
import { usePaged } from '@/lib/admin/use-paged';

type Link = z.infer<typeof adminTrackingLinkSchema>;

function LinkForm({
  link,
  onClose,
  onSaved,
}: {
  link: Link | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const t = useTranslations('admin.tracking');
  const c = useTranslations('common');
  const errText = useErrorText();
  const [campaign, setCampaign] = useState(link?.campaign ?? '');
  const [code, setCode] = useState('');
  const [fieldErr, setFieldErr] = useState<{ campaign?: string; code?: string }>({});
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit() {
    setErr(null);
    const parsed = link
      ? adminTrackingLinkPatchSchema.safeParse({ campaign })
      : adminTrackingLinkCreateSchema.safeParse({ campaign, ...(code ? { code } : {}) });
    if (!parsed.success) {
      const fe: { campaign?: string; code?: string } = {};
      for (const i of parsed.error.issues) {
        if (i.path[0] === 'campaign') fe.campaign = t('campaignInvalid');
        if (i.path[0] === 'code') fe.code = t('codeInvalid');
      }
      setFieldErr(fe);
      return;
    }
    setFieldErr({});
    setBusy(true);
    try {
      if (link)
        await adminFetch(`/api/admin/tracking-links/${link.id}`, {
          method: 'PATCH',
          body: parsed.data,
        });
      else await adminFetch('/api/admin/tracking-links', { method: 'POST', body: parsed.data });
      toast.success(c('saved'));
      onSaved();
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        closeLabel={c('close')}
        data-testid="tracking-form"
        aria-describedby={undefined}
      >
        <DialogHeader>
          <DialogTitle>{link ? t('edit') : t('new')}</DialogTitle>
        </DialogHeader>
        <Field label={t('campaign')} error={fieldErr.campaign}>
          {(p) => (
            <Input
              {...p}
              value={campaign}
              onChange={(e) => setCampaign(e.target.value)}
              maxLength={120}
              data-testid="tracking-campaign"
            />
          )}
        </Field>
        {!link ? (
          <Field label={t('code')} hint={t('codeHint')} error={fieldErr.code}>
            {(p) => (
              <Input
                {...p}
                value={code}
                onChange={(e) => setCode(e.target.value)}
                maxLength={32}
                className="font-mono"
                data-testid="tracking-code"
              />
            )}
          </Field>
        ) : null}
        {err ? (
          <p role="alert" className="text-sm text-destructive" data-testid="tracking-form-error">
            {err}
          </p>
        ) : null}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {c('cancel')}
          </Button>
          <Button onClick={submit} disabled={busy} data-testid="tracking-submit">
            {c('save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default function AdminTrackingPage() {
  const t = useTranslations('admin.tracking');
  const errText = useErrorText();
  const list = usePaged<Link>('/api/admin/tracking-links', {});
  const [form, setForm] = useState<{ link: Link | null } | null>(null);
  const [del, setDel] = useState<Link | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function copy(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      toast.success(t('copied'));
    } catch {
      toast.error(t('copyFailed'));
    }
  }
  async function remove() {
    if (!del) return;
    setBusy(true);
    setErr(null);
    try {
      await adminFetch(`/api/admin/tracking-links/${del.id}`, { method: 'DELETE' });
      toast.success(t('deleted'));
      setDel(null);
      list.reload();
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-6" data-testid="admin-tracking">
      <PageHeader
        title={t('title')}
        actions={
          <Button onClick={() => setForm({ link: null })} data-testid="tracking-new">
            <Plus aria-hidden className="h-4 w-4" />
            {t('new')}
          </Button>
        }
      />
      <ListState
        loading={list.loading}
        error={list.error}
        empty={list.items.length === 0}
        emptyTitle={t('emptyTitle')}
        emptyBody={t('emptyBody')}
        onRetry={list.reload}
        testId="tracking"
      >
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('campaign')}</TableHead>
              <TableHead>{t('url')}</TableHead>
              <TableHead>{t('clicks')}</TableHead>
              <TableHead>{t('registrations')}</TableHead>
              <TableHead title={t('qualifiedHint')}>{t('qualified')}</TableHead>
              <TableHead>{t('actions')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {list.items.map((l) => (
              <TableRow key={l.id} data-testid={`tracking-row-${l.id}`}>
                <TableCell className="font-semibold">{l.campaign}</TableCell>
                <TableCell className="font-mono text-xs" data-testid={`tracking-url-${l.id}`}>
                  {/* /r/:code — публичная часть контракта §5; url приходит с бэкенда */}
                  {l.url}
                </TableCell>
                <TableCell className="font-mono tabular-nums">{l.clicks}</TableCell>
                <TableCell className="font-mono tabular-nums">{l.registrations}</TableCell>
                <TableCell className="font-mono tabular-nums">{l.qualifiedCount}</TableCell>
                <TableCell>
                  <div className="flex gap-1">
                    <Button
                      size="icon"
                      variant="ghost"
                      onClick={() => copy(l.url)}
                      data-testid={`tracking-copy-${l.id}`}
                    >
                      <Copy aria-hidden className="h-4 w-4" />
                      <span className="sr-only">{t('copyUrl')}</span>
                    </Button>
                    <Button
                      size="icon"
                      variant="ghost"
                      onClick={() => setForm({ link: l })}
                      data-testid={`tracking-edit-${l.id}`}
                    >
                      <Pencil aria-hidden className="h-4 w-4" />
                      <span className="sr-only">{t('edit')}</span>
                    </Button>
                    <Button
                      size="icon"
                      variant="ghost"
                      onClick={() => setDel(l)}
                      data-testid={`tracking-delete-${l.id}`}
                    >
                      <Trash2 aria-hidden className="h-4 w-4" />
                      <span className="sr-only">{t('delete')}</span>
                    </Button>
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <LoadMore hasMore={list.hasMore} loading={list.loadingMore} onClick={list.loadMore} />
      </ListState>
      {form ? (
        <LinkForm
          link={form.link}
          onClose={() => setForm(null)}
          onSaved={() => {
            setForm(null);
            list.reload();
          }}
        />
      ) : null}
      <ConfirmDialog
        open={del !== null}
        onOpenChange={(o) => {
          if (!o) {
            setDel(null);
            setErr(null);
          }
        }}
        title={t('deleteTitle')}
        body={t('deleteConfirm')}
        confirmLabel={t('delete')}
        destructive
        busy={busy}
        error={err}
        onConfirm={remove}
        testId="tracking-delete-confirm"
      />
    </div>
  );
}
