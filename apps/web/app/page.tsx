import { getTranslations } from 'next-intl/server';

export default async function HomePage() {
  const t = await getTranslations('Home');
  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center p-6">
      <h1 className="text-3xl font-bold text-primary">{t('title')}</h1>
      <p className="text-muted-foreground">{t('tagline')}</p>
    </main>
  );
}
