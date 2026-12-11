'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import type { z } from 'zod';
import { ENTITY_TYPES, type adminAuditItemSchema } from '@kiskis/shared';
import { Input } from '@/components/ui/input';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Field, ListState, LoadMore, PageHeader, Select } from '@/components/admin/ui';
import { formatUtc } from '@/lib/admin/datetime';
import { useDebounced } from '@/lib/admin/use-debounced';
import { usePaged } from '@/lib/admin/use-paged';

type AuditItem = z.infer<typeof adminAuditItemSchema>;

export default function AdminAuditPage() {
  const t = useTranslations('admin.audit');
  const [entityType, setEntityType] = useState('');
  const [entityId, setEntityId] = useState('');
  const [actorId, setActorId] = useState('');
  const [action, setAction] = useState('');
  const text = useDebounced({ entityId, actorId, action }, 350);
  const list = usePaged<AuditItem>('/api/admin/audit', {
    entityType,
    entityId: text.entityId.trim(),
    actorId: text.actorId.trim(),
    action: text.action.trim().toUpperCase(),
  });

  return (
    <div className="flex flex-col gap-6" data-testid="admin-audit">
      <PageHeader title={t('title')} />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Field label={t('entityType')}>
          {(p) => (
            <Select
              {...p}
              value={entityType}
              onChange={(e) => setEntityType(e.target.value)}
              data-testid="audit-filter-entityType"
            >
              <option value="">{t('any')}</option>
              {ENTITY_TYPES.map((e) => (
                <option key={e} value={e}>
                  {e}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label={t('entityId')}>
          {(p) => (
            <Input
              {...p}
              value={entityId}
              maxLength={64}
              onChange={(e) => setEntityId(e.target.value)}
              className="font-mono"
              data-testid="audit-filter-entityId"
            />
          )}
        </Field>
        <Field label={t('actorId')}>
          {(p) => (
            <Input
              {...p}
              value={actorId}
              maxLength={64}
              onChange={(e) => setActorId(e.target.value)}
              className="font-mono"
              data-testid="audit-filter-actorId"
            />
          )}
        </Field>
        <Field label={t('action')}>
          {(p) => (
            <Input
              {...p}
              value={action}
              maxLength={40}
              onChange={(e) => setAction(e.target.value)}
              placeholder="MATCH_CANCEL"
              className="font-mono"
              data-testid="audit-filter-action"
            />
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
        testId="audit"
      >
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('when')}</TableHead>
              <TableHead>{t('actor')}</TableHead>
              <TableHead>{t('action')}</TableHead>
              <TableHead>{t('target')}</TableHead>
              <TableHead>{t('details')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {list.items.map((a) => (
              <TableRow key={a.id} data-testid={`audit-row-${a.id}`}>
                <TableCell className="whitespace-nowrap font-mono text-xs">
                  {formatUtc(a.createdAt)} UTC
                </TableCell>
                <TableCell>{a.actor.email ?? a.actor.id}</TableCell>
                <TableCell className="font-mono text-xs font-semibold">{a.action}</TableCell>
                <TableCell className="font-mono text-xs">
                  {a.entityType} · {a.entityId}
                </TableCell>
                <TableCell>
                  {a.meta ? (
                    <details>
                      <summary className="cursor-pointer text-xs text-primary">{t('show')}</summary>
                      <pre className="mt-1 max-w-md overflow-x-auto rounded bg-secondary p-2 font-mono text-xs">
                        {JSON.stringify(a.meta, null, 2)}
                      </pre>
                    </details>
                  ) : (
                    '—'
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <LoadMore hasMore={list.hasMore} loading={list.loadingMore} onClick={list.loadMore} />
      </ListState>
    </div>
  );
}
