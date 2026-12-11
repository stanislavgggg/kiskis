import { Suspense } from 'react';
import { getTranslations } from 'next-intl/server';
import { LeaderboardView } from '@/components/player/leaderboard-view';
import { ListSkeleton } from '@/components/player/list-skeleton';

export default async function Page() {
  const t = await getTranslations('leaderboard');
  return (
    <div className="flex flex-col gap-6" data-testid="leaderboard-page">
      <div>
        <h1 className="text-3xl font-extrabold">{t('title')}</h1>
        <p className="mt-1 text-muted-foreground">{t('subtitle')}</p>
      </div>
      <Suspense fallback={<ListSkeleton rows={2} />}>
        <LeaderboardView />
      </Suspense>
    </div>
  );
}
