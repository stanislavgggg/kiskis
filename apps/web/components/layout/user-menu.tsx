'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { signOut } from 'next-auth/react';
import { LogOut, User } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { cn } from '@/lib/utils';

/** Меню аватара в шапке: Profile + Sign out. Закрывается по Esc, клику снаружи и при навигации. */
export function UserMenu({ initial }: { initial: string }) {
  const t = useTranslations();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => setOpen(false), [pathname]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent | TouchEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        button.current?.focus();
      }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('touchstart', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('touchstart', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const item =
    'flex min-h-touch w-full items-center gap-3 px-4 text-left text-base font-semibold text-foreground hover:bg-olive focus-visible:bg-olive focus-visible:outline-none';

  return (
    <div ref={root} className="relative flex items-stretch">
      <button
        ref={button}
        type="button"
        data-testid="header-avatar"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className={cn(
          'flex w-16 items-center justify-center border-l text-lg font-bold hover:bg-olive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-foreground',
          open
            ? 'bg-primary text-primary-foreground hover:bg-primary-hover'
            : 'bg-background text-foreground',
        )}
      >
        <span aria-hidden>{initial}</span>
        <span className="sr-only">{t('nav.profile')}</span>
      </button>
      {open && (
        <div
          role="menu"
          data-testid="user-menu"
          className="absolute right-0 top-full z-50 w-56 max-w-[calc(100vw-1rem)] border bg-background"
        >
          <Link href="/profile" role="menuitem" data-testid="menu-profile" className={item}>
            <User aria-hidden className="h-4 w-4" />
            {t('nav.profile')}
          </Link>
          <button
            type="button"
            role="menuitem"
            data-testid="menu-sign-out"
            className={cn(item, 'border-t')}
            onClick={() => signOut({ callbackUrl: '/' })}
          >
            <LogOut aria-hidden className="h-4 w-4" />
            {t('common.signOut')}
          </button>
        </div>
      )}
    </div>
  );
}
