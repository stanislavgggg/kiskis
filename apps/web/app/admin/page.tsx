'use client';

import { useTranslations } from 'next-intl';
import type { z } from 'zod';
import type { dashboardResponseSchema } from '@kiskis/shared';
import { KpiCard } from '@/components/brand/kpi-card';
import { Skeleton } from '@/components/ui/skeleton';
import { ErrorState } from '@/components/brand/error-state';
import { PageHeader } from '@/components/admin/ui';
import { useErrorText } from '@/components/admin/use-error-text';
import { adminFetch } from '@/lib/admin/api';
import { useAsync } from '@/lib/admin/use-async';

type Dashboard = z.infer<typeof dashboardResponseSchema>;
const KPIS = ['totalUsers', 'activeTournaments', 'todaysFixtures', 'pendingResults'] as const;

export default function AdminDashboardPage() {
  const t = useTranslations('admin.dashboard');
  const c = useTranslations('common');
  const errText = useErrorText();
  const { data, error, loading, reload } = useAsync(
    () => adminFetch<Dashboard>('/api/admin/dashboard'),
    [],
  );
  return (
    <div className="flex flex-col gap-6" data-testid="admin-dashboard">
      <PageHeader title={t('title')} />
      {error ? (
        <ErrorState title={errText(error)} retryLabel={c('retry')} onRetry={reload} />
      ) : (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {KPIS.map((k) =>
            loading || !data ? (
              <Skeleton key={k} className="h-24" aria-busy />
            ) : (
              <div key={k} data-testid={`kpi-${k}`}>
                <KpiCard label={t(k)} value={data[k]} hint={t(`${k}Hint`)} />
              </div>
            ),
          )}
        </div>
      )}
    </div>
  );
}
