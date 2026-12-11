import { getTranslations } from 'next-intl/server';
import { TournamentsList } from '@/components/player/tournaments-list';

export default async function Page() {
  const t = await getTranslations('tournaments');
  return (
    <div className="flex flex-col gap-6" data-testid="tournaments-page">
      <div>
        <h1 className="text-3xl font-extrabold">{t('title')}</h1>
        <p className="mt-1 text-muted-foreground">{t('subtitle')}</p>
      </div>
      <TournamentsList />
    </div>
  );
}
