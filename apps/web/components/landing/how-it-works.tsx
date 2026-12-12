import { useTranslations } from 'next-intl';
import { Card } from '@/components/ui/card';

const STEPS = [1, 2, 3] as const;

export function HowItWorks() {
  const t = useTranslations('landing');
  return (
    <section id="how-it-works" data-testid="how-it-works" className="scroll-mt-20">
      <h2 className="mb-6 text-2xl font-bold tracking-tight">{t('howTitle')}</h2>
      <div className="grid gap-8 md:grid-cols-2 md:items-start">
        <ol className="flex flex-col gap-6">
          {STEPS.map((n) => (
            <li key={n} className="flex gap-4">
              <span className="text-3xl font-extrabold leading-none tabular-nums text-primary">
                {n}
              </span>
              <div>
                <h3 className="font-semibold">{t(`step${n}Title`)}</h3>
                <p className="text-sm text-muted-foreground">{t(`step${n}Body`)}</p>
              </div>
            </li>
          ))}
        </ol>
        <Card data-testid="landing-preview" className="flex flex-col gap-3 p-4">
          <div className="flex items-center justify-between">
            <h3 className="font-semibold">{t('previewTitle')}</h3>
            <span className="text-sm text-muted-foreground">{t('previewRound', { n: 1 })}</span>
          </div>
          <div className="flex items-center justify-between border-t pt-3 text-sm">
            <span className="text-muted-foreground">{t('previewStarts')}</span>
            <span className="tabular-nums">02:14:09</span>
          </div>
          <div className="flex items-center justify-between rounded-lg border border-primary px-3 py-2">
            <span className="text-sm text-muted-foreground">{t('previewPick')}</span>
            <span className="text-sm font-semibold text-primary">{t('previewLocked')}</span>
          </div>
        </Card>
      </div>
    </section>
  );
}
