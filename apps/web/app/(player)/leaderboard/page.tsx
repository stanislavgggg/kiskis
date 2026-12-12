import { Suspense } from 'react';
import { getTranslations } from 'next-intl/server';
import { LeaderboardView } from '@/components/player/leaderboard-view';
import { ListSkeleton } from '@/components/player/list-skeleton';

export default async function Page() {
  const t = await getTranslations('leaderboard');
  return (
    <div className="flex flex-col gap-6" data-testid="leaderboard-page">
      <header className="border-b pb-6">
        <h1 className="text-4xl font-bold tracking-tight">
          {t('title')}
          <span className="text-primary">.</span>
        </h1>
        <p className="mt-2 text-muted-foreground">{t('subtitle')}</p>
      </header>
      <Suspense fallback={<ListSkeleton rows={2} />}>
        <LeaderboardView />
      </Suspense>
    </div>
  );
}
