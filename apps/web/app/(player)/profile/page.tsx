import { getTranslations } from 'next-intl/server';
import { ProfileView } from '@/components/player/profile-view';

export default async function Page() {
  const t = await getTranslations('profile');
  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-3xl font-extrabold">{t('title')}</h1>
      <ProfileView />
    </div>
  );
}
