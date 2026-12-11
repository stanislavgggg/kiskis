import { getTranslations } from 'next-intl/server';
import { KpiCard } from '@/components/brand/kpi-card';

export default async function AdminDashboardPage() {
  const t = await getTranslations('admin.dashboard');
  const kpis = ['totalUsers', 'activeTournaments', 'todaysFixtures', 'pendingResults'] as const;
  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-3xl font-extrabold">{t('title')}</h1>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {kpis.map((k) => (
          <KpiCard key={k} label={t(k)} value="—" />
        ))}
      </div>
      <p className="text-sm text-muted-foreground">{t('emptyHint')}</p>
    </div>
  );
}
