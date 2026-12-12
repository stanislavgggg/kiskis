'use client';

import { useRouter } from 'next/navigation';
import { SignInDialog, type SignInProviders } from './signin-form';

/**
 * Обёртка закрытия модалки входа.
 * `intercepted` — открыта мягкой навигацией (router.back() вернёт на прежнюю страницу);
 * прямой заход на /signin — закрытие ведёт на главную.
 */
export function SignInModal({
  intercepted,
  ...props
}: {
  intercepted: boolean;
  providers: SignInProviders;
  telegramBot: string | null;
  callbackUrl: string;
  errorCode: string | null;
}) {
  const router = useRouter();
  return (
    <SignInDialog {...props} onClose={() => (intercepted ? router.back() : router.push('/'))} />
  );
}
