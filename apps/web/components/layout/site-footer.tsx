import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { Wordmark } from '@/components/brand/wordmark';
import { externalLinks } from '@/lib/external-links';

/** Футер игрока. Support/Telegram — только если URL заданы в конфиге (env). */
export async function SiteFooter() {
  const t = await getTranslations();
  const { supportUrl, telegramUrl } = externalLinks();
  const linkCls =
    'inline-flex min-h-touch items-center text-sm text-muted-foreground hover:text-foreground';
  return (
    <footer className="border-t bg-background" data-testid="site-footer">
      <div className="mx-auto flex w-full max-w-screen-md flex-col gap-4 px-4 py-6 md:flex-row md:items-center md:justify-between md:px-6">
        <div className="flex flex-col gap-2">
          <Wordmark name={t('common.appName')} className="text-base" />
          <p className="max-w-md text-sm text-muted-foreground">{t('legal.footerNotice')}</p>
        </div>
        <nav aria-label={t('legal.footerNav')} className="flex flex-wrap gap-x-5">
          {supportUrl ? (
            <a href={supportUrl} className={linkCls} rel="noopener noreferrer" target="_blank">
              {t('legal.support')}
            </a>
          ) : null}
          <Link href="/rules" className={linkCls}>
            {t('nav.rules')}
          </Link>
          {telegramUrl ? (
            <a href={telegramUrl} className={linkCls} rel="noopener noreferrer" target="_blank">
              {t('legal.telegram')}
            </a>
          ) : null}
        </nav>
      </div>
    </footer>
  );
}
