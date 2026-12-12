import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { Pill } from '@/components/ui/pill';
import { LandingTournaments } from './landing-tournaments';

export function Hero() {
  const t = useTranslations('landing');
  return (
    <section
      data-testid="landing-hero"
      className="-mx-4 bg-[url('/hero-bg.webp')] bg-cover bg-top px-4 pb-8 pt-10 md:mx-0 md:rounded-2xl md:px-8"
    >
      <div className="flex flex-col items-start gap-5">
        <Pill data-testid="landing-pill">{t('pill')}</Pill>
        <h1 className="text-4xl font-extrabold tracking-tight md:text-5xl">
          {t('titleA')} {t('titleB')} <span className="text-primary">{t('titleC')}</span>
        </h1>
        <p className="max-w-md text-base text-muted-foreground">
          {t('subtitle')}{' '}
          <strong className="font-semibold text-foreground">{t('subtitleEm')}</strong>
        </p>
        <div className="flex w-full flex-col gap-3 sm:w-auto sm:flex-row-reverse">
          <Button asChild className="min-h-touch">
            <Link href="/tournaments" data-testid="landing-cta-tournaments">
              {t('ctaTournaments')} →
            </Link>
          </Button>
          <Button asChild variant="secondary" className="min-h-touch">
            <a href="#how-it-works" data-testid="landing-cta-how">
              {t('ctaHow')}
            </a>
          </Button>
        </div>
      </div>
      <div className="mt-8">
        <LandingTournaments />
      </div>
    </section>
  );
}
