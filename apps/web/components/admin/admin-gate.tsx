'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { ShieldAlert } from 'lucide-react';
import type { MeResponse } from '@kiskis/shared';
import { adminFetch } from '@/lib/admin/api';
import { useAsync } from '@/lib/admin/use-async';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/brand/empty-state';
import { ErrorState } from '@/components/brand/error-state';
import { ListSkeleton } from './ui';

/** Ссылка входа с возвратом на текущую страницу админки. */
export function signInHref(pathname: string, search: string): string {
  return `/signin?callbackUrl=${encodeURIComponent(pathname + (search ? `?${search}` : ''))}`;
}

/** Доступ к админке только для `role = ADMIN` (проверка по `/api/me`; сервер всё равно режет 403). */
export function AdminGate({ children }: { children: ReactNode }) {
  const t = useTranslations('admin.gate');
  const c = useTranslations('common');
  const pathname = usePathname();
  const { data, error, loading, reload } = useAsync(() => adminFetch<MeResponse>('/api/me'), []);

  if (loading && !data && !error) return <ListSkeleton rows={3} />;
  if (error?.status === 401 || error?.status === 403 || (data && data.role !== 'ADMIN')) {
    return (
      <div data-testid="admin-forbidden">
        <EmptyState
          icon={ShieldAlert}
          title={error?.status === 401 ? t('signInTitle') : t('forbiddenTitle')}
          body={error?.status === 401 ? t('signInBody') : t('forbiddenBody')}
          action={
            <Button asChild variant="outline">
              <Link
                href={
                  error?.status === 401
                    ? signInHref(pathname, window.location.search.replace(/^\?/, ''))
                    : '/tournaments'
                }
              >
                {error?.status === 401 ? t('signIn') : t('backToGame')}
              </Link>
            </Button>
          }
        />
      </div>
    );
  }
  if (error) return <ErrorState title={t('loadError')} retryLabel={c('retry')} onRetry={reload} />;
  return <>{children}</>;
}
