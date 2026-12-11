'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { ErrorState } from '@/components/brand/error-state';
import { Button } from '@/components/ui/button';
import type { ApiClientError } from '@/lib/api/client';

/** Единая подпись для любого `error.code` контракта (ключи `apiErrors.*`). */
export function useApiErrorText() {
  const t = useTranslations('apiErrors');
  return (e: { code: string }) => (t.has(e.code) ? t(e.code) : t('UNKNOWN'));
}

/** Блок ошибки экрана: человеческий текст, «Try again»; для 401 — ещё и кнопка входа. */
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
  const unauth = error.code === 'UNAUTHENTICATED';
  return (
    <div data-testid="api-error" data-code={error.code} className="flex flex-col gap-3">
      <ErrorState
        title={title}
        body={text(error)}
        retryLabel={t('common.retry')}
        onRetry={unauth ? undefined : onRetry}
      />
      {unauth ? (
        <Button asChild data-testid="error-sign-in">
          <Link href="/signin">{t('common.signIn')}</Link>
        </Button>
      ) : null}
    </div>
  );
}
