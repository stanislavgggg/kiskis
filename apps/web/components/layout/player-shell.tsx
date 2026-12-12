import type { ReactNode } from 'react';
import Link from 'next/link';
import { Medal, ScrollText, Trophy } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import { Wordmark } from '@/components/brand/wordmark';
import { Button } from '@/components/ui/button';
import { auth } from '@/server/auth/auth';
import { NavLink } from './nav-link';
import { SiteFooter } from './site-footer';

/** Сессия для шапки: любая ошибка (нет env/БД) = гость, шапка не должна ронять страницу. */
async function headerUser(): Promise<{ initial: string } | null> {
  try {
    const session = await auth();
    if (!session?.user) return null;
    const src = session.user.name || session.user.email || '';
    return { initial: (src.trim()[0] ?? '•').toUpperCase() };
  } catch {
    return null;
  }
}

const ITEMS = [
  { href: '/tournaments', key: 'tournaments', Icon: Trophy },
  { href: '/leaderboard', key: 'leaderboard', Icon: Medal },
  { href: '/rules', key: 'rules', Icon: ScrollText },
] as const;

/** Mobile-first: нижний таб-бар (<md) + верхнее меню (≥md); профиль — в хедере. */
export async function PlayerShell({ children }: { children: ReactNode }) {
  const t = await getTranslations();
  const user = await headerUser();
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
          {user ? (
            <NavLink
              href="/profile"
              data-testid="header-avatar"
              className="inline-flex h-11 w-11 items-center justify-center rounded-full border border-line-strong bg-secondary text-sm font-semibold text-foreground hover:bg-accent"
              activeClassName="border-primary"
            >
              <span aria-hidden>{user.initial}</span>
              <span className="sr-only">{t('nav.profile')}</span>
            </NavLink>
          ) : (
            <Button asChild variant="secondary" size="sm" className="min-h-touch">
              <Link href="/signin" data-testid="header-signin">
                {t('nav.signIn')}
              </Link>
            </Button>
          )}
        </div>
      </header>
      <main className="mx-auto w-full max-w-screen-md flex-1 px-4 pb-10 pt-6 md:px-6">
        {children}
      </main>
      <div className="pb-16 md:pb-0">
        <SiteFooter />
      </div>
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
