import { useTranslations } from 'next-intl';
import { GridCell, LineGrid } from '@/components/ui/grid';

const STEPS = [1, 2, 3] as const;

export function HowItWorks() {
  const t = useTranslations('landing');
  return (
    <section id="how-it-works" data-testid="how-it-works" className="scroll-mt-16">
      <LineGrid className="grid-cols-1">
        <GridCell>
          <h2 className="text-h2">{t('howTitle')}</h2>
        </GridCell>
      </LineGrid>
      <LineGrid className="grid-cols-1 md:grid-cols-3">
        {STEPS.map((n) => (
          <GridCell key={n} className="flex flex-col gap-4 md:gap-8">
            <span aria-hidden className="text-num-xl text-primary tabular-nums">
              {n}
            </span>
            <div>
              <h3 className="text-2xl font-bold">
                <span className="sr-only">{n}. </span>
                {t(`step${n}Title`)}
              </h3>
              <p className="mt-2 text-base text-muted-foreground">{t(`step${n}Body`)}</p>
            </div>
          </GridCell>
        ))}
      </LineGrid>
    </section>
  );
}
