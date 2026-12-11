'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { ListState, LoadMore, PageHeader, StatusPill } from '@/components/admin/ui';
import { TournamentForm, type AdminTournament } from '@/components/admin/tournament-form';
import { formatUtc } from '@/lib/admin/datetime';
import { usePaged } from '@/lib/admin/use-paged';

export default function AdminTournamentsPage() {
  const t = useTranslations('admin.tournaments');
  const sp = useTranslations('sport');
  const router = useRouter();
  const list = usePaged<AdminTournament>('/api/admin/tournaments', {});
  const [creating, setCreating] = useState(false);

  return (
    <div className="flex flex-col gap-6" data-testid="admin-tournaments">
      <PageHeader
        title={t('title')}
        actions={
          <Button onClick={() => setCreating(true)} data-testid="tournament-new">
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
        testId="tournaments"
      >
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('name')}</TableHead>
              <TableHead>{t('sport')}</TableHead>
              <TableHead>{t('status')}</TableHead>
              <TableHead>{t('prizePool')}</TableHead>
              <TableHead>{t('startAt')}</TableHead>
              <TableHead>{t('endAt')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {list.items.map((x) => (
              <TableRow key={x.id} data-testid={`tournament-row-${x.id}`}>
                <TableCell className="font-semibold">
                  <Link
                    href={`/admin/tournaments/${x.id}`}
                    className="text-primary hover:underline"
                    data-testid={`tournament-open-${x.id}`}
                  >
                    {x.name}
                  </Link>
                </TableCell>
                <TableCell>{sp(x.sport.toLowerCase())}</TableCell>
                <TableCell>
                  <StatusPill status={x.status} />
                </TableCell>
                <TableCell className="font-mono tabular-nums">{x.prizePool}</TableCell>
                <TableCell className="font-mono text-xs">{formatUtc(x.startAt)}</TableCell>
                <TableCell className="font-mono text-xs">{formatUtc(x.endAt)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <LoadMore hasMore={list.hasMore} loading={list.loadingMore} onClick={list.loadMore} />
      </ListState>
      {creating ? (
        <TournamentForm
          tournament={null}
          onClose={() => setCreating(false)}
          onSaved={(x) => {
            setCreating(false);
            router.push(`/admin/tournaments/${x.id}`);
          }}
        />
      ) : null}
    </div>
  );
}
