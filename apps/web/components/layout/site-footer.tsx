import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { Wordmark } from '@/components/brand/wordmark';
import { externalLinks } from '@/lib/external-links';

/** Футер на линиях сетки: ячейка с лого и юр. строкой + ячейка ссылок. Support/Telegram — только при реальных URL. */
export async function SiteFooter() {
  const t = await getTranslations();
  const { supportUrl, telegramUrl } = externalLinks();
  const linkCls =
    'flex min-h-touch items-center border-b px-5 text-base font-semibold text-foreground hover:bg-olive hover:text-primary last:border-b-0 md:px-8';
  return (
    <footer className="border-t bg-background" data-testid="site-footer">
      <div className="mx-auto grid w-full max-w-[1200px] border-x md:grid-cols-[minmax(0,1fr)_280px]">
        <div className="flex flex-col gap-3 p-5 md:p-8">
          <Link
            href="/"
            data-testid="footer-logo"
            aria-label={t('common.appName')}
            className="w-fit"
          >
            <Wordmark name={t('common.appName')} />
          </Link>
          <p className="max-w-md text-base text-muted-foreground">{t('legal.footerNotice')}</p>
        </div>
        <nav
          aria-label={t('legal.footerNav')}
          className="flex flex-col border-t md:border-l md:border-t-0"
        >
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
