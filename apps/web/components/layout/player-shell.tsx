import type { ReactNode } from 'react';
import Link from 'next/link';
import { Medal, ScrollText, Trophy, User } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import { Wordmark } from '@/components/brand/wordmark';
import { NavLink } from './nav-link';

const ITEMS = [
  { href: '/tournaments', key: 'tournaments', Icon: Trophy },
  { href: '/leaderboard', key: 'leaderboard', Icon: Medal },
  { href: '/rules', key: 'rules', Icon: ScrollText },
] as const;

/** Mobile-first: нижний таб-бар (<md) + верхнее меню (≥md); профиль — в хедере. */
export async function PlayerShell({ children }: { children: ReactNode }) {
  const t = await getTranslations();
  return (
    <div className="flex min-h-screen flex-col">
      <header className="sticky top-0 z-40 border-b bg-background/95 backdrop-blur">
        <div className="mx-auto flex h-14 w-full max-w-screen-md items-center justify-between px-4 md:px-6">
          <Link href="/tournaments" aria-label={t('common.appName')}>
            <Wordmark name={t('common.appName')} />
          </Link>
          <nav aria-label={t('nav.menu')} className="hidden items-center gap-1 md:flex">
            {ITEMS.map(({ href, key }) => (
              <NavLink
                key={key}
                href={href}
                className="inline-flex min-h-touch items-center rounded-lg px-3 text-sm font-semibold text-muted-foreground hover:bg-accent"
                activeClassName="text-primary"
              >
                {t(`nav.${key}`)}
              </NavLink>
            ))}
          </nav>
          <NavLink
            href="/profile"
            className="inline-flex h-11 w-11 items-center justify-center rounded-full border border-input text-muted-foreground hover:bg-accent"
            activeClassName="border-primary text-primary"
          >
            <User aria-hidden className="h-5 w-5" />
            <span className="sr-only">{t('nav.profile')}</span>
          </NavLink>
        </div>
      </header>
      <main className="mx-auto w-full max-w-screen-md flex-1 px-4 pb-24 pt-6 md:px-6 md:pb-10">
        {children}
      </main>
      <footer className="mx-auto hidden w-full max-w-screen-md px-6 pb-6 text-xs text-muted-foreground md:block">
        {t('legal.freeToPlayNotice')}
      </footer>
      <nav
        aria-label={t('nav.menu')}
        className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-3 border-t bg-background/95 backdrop-blur md:hidden"
      >
        {ITEMS.map(({ href, key, Icon }) => (
          <NavLink
            key={key}
            href={href}
            className="flex min-h-14 flex-col items-center justify-center gap-0.5 text-xs font-semibold text-muted-foreground"
            activeClassName="text-primary"
          >
            <Icon aria-hidden className="h-5 w-5" />
            {t(`nav.${key}`)}
          </NavLink>
        ))}
      </nav>
    </div>
  );
}
