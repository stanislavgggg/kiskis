'use client';

import { useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { signOut } from 'next-auth/react';
import { useTranslations } from 'next-intl';
import {
  CreditCard,
  Link2,
  LogOut,
  LayoutDashboard,
  Menu,
  ScrollText,
  Swords,
  Trophy,
  Users,
} from 'lucide-react';
import { Wordmark } from '@/components/brand/wordmark';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { NavLink } from './nav-link';

const ITEMS = [
  { href: '/admin', key: 'dashboard', Icon: LayoutDashboard, exact: true },
  { href: '/admin/tournaments', key: 'tournaments', Icon: Trophy },
  { href: '/admin/matches', key: 'matches', Icon: Swords },
  { href: '/admin/users', key: 'users', Icon: Users },
  { href: '/admin/payouts', key: 'payouts', Icon: CreditCard },
  { href: '/admin/tracking', key: 'trackingLinks', Icon: Link2 },
  { href: '/admin/audit', key: 'auditLog', Icon: ScrollText },
] as const;

function SignOutButton({ className }: { className?: string }) {
  const t = useTranslations('common');
  return (
    <button
      type="button"
      data-testid="admin-sign-out"
      onClick={() => signOut({ callbackUrl: '/' })}
      className={className}
    >
      <LogOut aria-hidden className="h-4 w-4" />
      {t('signOut')}
    </button>
  );
}

function AdminNav({ onNavigate }: { onNavigate?: () => void }) {
  const t = useTranslations('admin.nav');
  return (
    <nav aria-label={t('dashboard')} className="flex flex-col gap-1">
      {ITEMS.map((item) => (
        <NavLink
          key={item.key}
          href={item.href}
          exact={'exact' in item ? item.exact : false}
          className="flex min-h-touch items-center gap-3 px-3 text-base font-semibold text-muted-foreground hover:bg-olive hover:text-foreground"
          activeClassName="bg-olive text-primary"
        >
          <span onClick={onNavigate} className="contents">
            <item.Icon aria-hidden className="h-4 w-4" />
            {t(item.key)}
          </span>
        </NavLink>
      ))}
    </nav>
  );
}

/** <md — drawer (burger), ≥md — боковая панель 240 px. */
export function AdminShell({ children }: { children: ReactNode }) {
  const t = useTranslations();
  const [open, setOpen] = useState(false);
  // Radix-порталы (Dialog, Sheet, Toast, Popover) рендерятся в <body>, вне обёртки: тема админки
  // дублируется на body, пока открыта админка (GGG-157). На странице игрока класса нет.
  useEffect(() => {
    document.body.classList.add('admin-theme');
    return () => document.body.classList.remove('admin-theme');
  }, []);
  return (
    <div
      data-testid="admin-shell"
      className="admin-theme min-h-screen w-full max-w-full bg-background text-foreground md:grid md:grid-cols-[var(--admin-sidebar-w)_minmax(0,1fr)]"
    >
      <aside className="hidden border-r bg-card p-4 md:sticky md:top-0 md:flex md:h-screen md:flex-col">
        <Link href="/admin" className="mb-6 block px-3" aria-label={t('common.appName')}>
          <Wordmark name={t('common.appName')} />
        </Link>
        <AdminNav />
        <SignOutButton className="mt-auto flex min-h-touch items-center gap-3 px-3 text-base font-semibold text-muted-foreground hover:bg-olive hover:text-foreground" />
      </aside>
      <div className="flex min-w-0 max-w-full flex-col">
        <header className="sticky top-0 z-40 flex h-14 items-center gap-2 border-b bg-background/95 px-4 backdrop-blur md:hidden">
          <Dialog open={open} onOpenChange={setOpen}>
            <Button variant="ghost" size="icon" onClick={() => setOpen(true)}>
              <Menu aria-hidden className="h-5 w-5" />
              <span className="sr-only">{t('nav.menu')}</span>
            </Button>
            <DialogContent closeLabel={t('common.close')} aria-describedby={undefined}>
              <DialogTitle>{t('nav.admin')}</DialogTitle>
              <AdminNav onNavigate={() => setOpen(false)} />
              <SignOutButton className="flex min-h-touch w-full items-center gap-3 border-t px-3 text-base font-semibold text-muted-foreground hover:bg-olive hover:text-foreground" />
            </DialogContent>
          </Dialog>
          <Wordmark name={t('common.appName')} />
          <SignOutButton className="ml-auto flex min-h-touch items-center gap-2 px-2 text-sm font-semibold text-muted-foreground hover:text-foreground" />
        </header>
        <main className="mx-auto w-full min-w-0 max-w-[1200px] flex-1 p-4 md:p-6">{children}</main>
      </div>
    </div>
  );
}
