import { getTranslations } from 'next-intl/server';
import { Card } from '@/components/ui/card';

const SECTIONS = [
  'howItWorks',
  'survive',
  'picks',
  'deadline',
  'skillScore',
  'winners',
  'fairPlay',
] as const;

export default async function Page() {
  const t = await getTranslations('rules');
  const legal = await getTranslations('legal');
  return (
    <div className="flex flex-col gap-6" data-testid="rules-page">
      <div>
        <h1 className="text-3xl font-extrabold">{t('title')}</h1>
        <p className="mt-1 text-muted-foreground">{t('intro')}</p>
      </div>
      {SECTIONS.map((key) => (
        <Card key={key} className="flex flex-col gap-1 p-4" data-testid={`rules-${key}`}>
          <h2 className="text-lg font-bold">{t(`sections.${key}.title`)}</h2>
          <p className="text-sm text-muted-foreground">{t(`sections.${key}.body`)}</p>
        </Card>
      ))}
      <p className="text-sm font-semibold text-primary" data-testid="rules-free-to-play">
        {legal('freeToPlayNotice')}
      </p>
    </div>
  );
}
