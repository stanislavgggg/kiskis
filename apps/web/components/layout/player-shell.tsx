import type { ReactNode } from 'react';
import Link from 'next/link';
import { Medal, ScrollText, Trophy } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import { Wordmark } from '@/components/brand/wordmark';
import { getPrisma } from '@kiskis/db';
import { auth } from '@/server/auth/auth';
import { NavLink } from './nav-link';
import { SiteFooter } from './site-footer';

/** Сессия для шапки: любая ошибка (нет env/БД) = гость, шапка не должна ронять страницу. */
async function headerUser(): Promise<{ initial: string; isAdmin: boolean } | null> {
  try {
    const session = await auth();
    if (!session?.user) return null;
    const src = session.user.name || session.user.email || '';
    const initial = (src.trim()[0] ?? '•').toUpperCase();
    let isAdmin = false;
    try {
      const u = await getPrisma().user.findUnique({
        where: { id: session.user.id },
        select: { role: true },
      });
      isAdmin = u?.role === 'ADMIN';
    } catch {
      /* роль не определилась — ссылку Admin не показываем */
    }
    return { initial, isAdmin };
  } catch {
    return null;
  }
}

const ITEMS = [
  { href: '/tournaments', key: 'tournaments', Icon: Trophy },
  { href: '/leaderboard', key: 'leaderboard', Icon: Medal },
  { href: '/rules', key: 'rules', Icon: ScrollText },
] as const;

/**
 * Каркас игрока в стиле Olympiq: рамка 1200px на линиях сетки, шапка 64px (логотип | навигация | лаймовый
 * «Sign in» / аватар во всю высоту справа), футер на линиях. <md — нижний таб-бар вместо меню в шапке.
 * Содержимое экранов — колонка 768px с отступами; экраны на всю ширину рамки (главная) рисуют свою сетку.
 */
export async function PlayerShell({
  children,
  wide = false,
}: {
  children: ReactNode;
  /** На всю ширину рамки 1200px (главная сама рисует сетку), без колонки 768px. */
  wide?: boolean;
}) {
  const t = await getTranslations();
  const user = await headerUser();
  return (
    <div className="flex min-h-screen flex-col">
      <header className="sticky top-0 z-40 border-b bg-background">
        <div className="mx-auto flex h-16 w-full max-w-[1200px] items-stretch border-x">
          <Link
            href="/tournaments"
            aria-label={t('common.appName')}
            className="flex items-center border-r px-4 hover:bg-olive md:px-6"
          >
            <Wordmark name={t('common.appName')} />
          </Link>
          <nav aria-label={t('nav.menu')} className="hidden items-stretch md:flex">
            {ITEMS.map(({ href, key }) => (
              <NavLink
                key={key}
                href={href}
                className="flex items-center border-r px-6 text-base font-semibold text-foreground hover:bg-olive"
                activeClassName="text-primary"
              >
                {t(`nav.${key}`)}
              </NavLink>
            ))}
          </nav>
          <div className="ml-auto flex items-stretch">
            {user?.isAdmin ? (
              <NavLink
                href="/admin"
                data-testid="header-admin"
                className="flex items-center border-l px-4 text-base font-semibold text-foreground hover:bg-olive md:px-6"
                activeClassName="text-primary"
              >
                {t('nav.admin')}
              </NavLink>
            ) : null}
            {user ? (
              <NavLink
                href="/profile"
                data-testid="header-avatar"
                className="flex w-16 items-center justify-center border-l bg-background text-lg font-bold text-foreground hover:bg-olive"
                activeClassName="bg-primary text-primary-foreground hover:bg-primary-hover"
              >
                <span aria-hidden>{user.initial}</span>
                <span className="sr-only">{t('nav.profile')}</span>
              </NavLink>
            ) : (
              <Link
                href="/signin"
                data-testid="header-signin"
                className="flex items-center bg-primary px-5 text-base font-semibold text-primary-foreground transition-colors hover:bg-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-foreground md:px-9 md:text-lg"
              >
                {t('nav.signIn')}
              </Link>
            )}
          </div>
        </div>
      </header>
      <main className="mx-auto w-full max-w-[1200px] flex-1 border-x">
        {wide ? (
          children
        ) : (
          <div className="mx-auto w-full max-w-screen-md px-4 pb-10 pt-6 md:px-6 md:pt-10">
            {children}
          </div>
        )}
      </main>
      <div className="pb-16 md:pb-0">
        <SiteFooter />
      </div>
      <nav
        aria-label={t('nav.menu')}
        className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-3 border-t bg-background md:hidden"
      >
        {ITEMS.map(({ href, key, Icon }) => (
          <NavLink
            key={key}
            href={href}
            className="flex min-h-14 flex-col items-center justify-center gap-0.5 border-r text-xs font-semibold text-muted-foreground last:border-r-0"
            activeClassName="bg-olive text-primary"
          >
            <Icon aria-hidden className="h-5 w-5" />
            {t(`nav.${key}`)}
          </NavLink>
        ))}
      </nav>
    </div>
  );
}
