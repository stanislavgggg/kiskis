'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { ErrorState } from '@/components/brand/error-state';
import { Button } from '@/components/ui/button';
import type { ApiClientError } from '@/lib/api/client';

/** Единая подпись для любого `error.code` контракта (ключи `apiErrors.*`). */
export function useApiErrorText() {
  const t = useTranslations('apiErrors');
  return (e: { code: string }) => (t.has(e.code) ? t(e.code) : t('UNKNOWN'));
}

/** Гость (401) — не сбой: нейтральная строка и один CTA входа с возвратом на текущий экран. */
export function GuestSignIn() {
  const t = useTranslations('common');
  const pathname = usePathname() || '/';
  return (
    <div
      data-testid="guest-sign-in"
      className="flex flex-col items-start gap-4 border border-border bg-card p-6"
    >
      <p className="text-body-lg text-muted-foreground">{t('guestNote')}</p>
      <Button asChild data-testid="error-sign-in">
        <Link href={`/signin?callbackUrl=${encodeURIComponent(pathname)}`}>{t('signIn')}</Link>
      </Button>
    </div>
  );
}

/** Блок ошибки экрана: человеческий текст и «Try again»; для 401 — нейтральный гостевой CTA. */
export function ApiErrorView({
  error,
  title,
  onRetry,
}: {
  error: ApiClientError;
  title: string;
  onRetry?: () => void;
}) {
  const t = useTranslations();
  const text = useApiErrorText();
  if (error.code === 'UNAUTHENTICATED') return <GuestSignIn />;
  return (
    <div data-testid="api-error" data-code={error.code} className="flex flex-col gap-3">
      <ErrorState
        title={title}
        body={text(error)}
        retryLabel={t('common.retry')}
        onRetry={onRetry}
      />
    </div>
  );
}
