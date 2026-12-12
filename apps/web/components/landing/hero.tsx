import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { GridCell, LineGrid } from '@/components/ui/grid';

export function Hero() {
  const t = useTranslations('landing');
  return (
    <LineGrid data-testid="landing-hero" className="grid-cols-1">
      <GridCell className="flex flex-col items-start gap-6 py-12 md:gap-8 md:py-20">
        <h1 className="text-display">
          {t('titleA')} {t('titleB')} {t('titleC')}
          <span className="text-primary">.</span>
        </h1>
        <p className="max-w-2xl text-body-lg text-muted-foreground">
          {t('subtitle')}{' '}
          <strong className="font-semibold text-foreground">{t('subtitleEm')}</strong>
        </p>
        <div className="flex w-full flex-col gap-3 min-[480px]:w-auto min-[480px]:flex-row">
          <Button asChild>
            <Link href="/tournaments" data-testid="landing-cta-tournaments">
              {t('ctaTournaments')} →
            </Link>
          </Button>
          <Button asChild variant="secondary">
            <a href="#how-it-works" data-testid="landing-cta-how">
              {t('ctaHow')}
            </a>
          </Button>
        </div>
      </GridCell>
    </LineGrid>
  );
}
