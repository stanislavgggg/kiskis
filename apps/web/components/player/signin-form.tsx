'use client';

import { useEffect, useRef, useState } from 'react';
import { signIn } from 'next-auth/react';
import { useTranslations } from 'next-intl';
import { safeCallbackPath } from '@/lib/safe-callback';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';

export interface SignInProviders {
  email: boolean;
  google: boolean;
  telegram: boolean;
}

interface TelegramUser {
  id: number;
  auth_date: number;
  hash: string;
  [k: string]: unknown;
}

declare global {
  interface Window {
    onLastPickTelegramAuth?: (u: TelegramUser) => void;
  }
}

function TelegramWidget({
  botUsername,
  onAuth,
}: {
  botUsername: string;
  onAuth: (u: TelegramUser) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const cb = useRef(onAuth);
  cb.current = onAuth;
  useEffect(() => {
    window.onLastPickTelegramAuth = (u) => cb.current(u);
    const el = ref.current;
    if (!el) return;
    const s = document.createElement('script');
    s.src = 'https://telegram.org/js/telegram-widget.js?22';
    s.async = true;
    s.setAttribute('data-telegram-login', botUsername);
    s.setAttribute('data-size', 'large');
    s.setAttribute('data-userpic', 'false');
    s.setAttribute('data-onauth', 'onLastPickTelegramAuth(user)');
    el.appendChild(s);
    return () => {
      el.innerHTML = '';
      delete window.onLastPickTelegramAuth;
    };
  }, [botUsername]);
  return <div ref={ref} data-testid="telegram-widget" className="flex justify-center" />;
}

/** Вход: email magic link, Google, Telegram Login (провайдеры включаются конфигом сервера). */
export function SignInForm({
  providers,
  telegramBot,
  callbackUrl,
  errorCode,
}: {
  providers: SignInProviders;
  telegramBot: string | null;
  callbackUrl: string;
  errorCode: string | null;
}) {
  const t = useTranslations('auth');
  const tc = useTranslations('common');
  const [email, setEmail] = useState('');
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(errorCode);

  const errText = (code: string | null) =>
    code ? (t.has(`errors.${code}`) ? t(`errors.${code}`) : t('errors.default')) : null;

  const submitEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim()) return;
    setSending(true);
    setError(null);
    try {
      const res = await signIn('nodemailer', { email: email.trim(), callbackUrl, redirect: false });
      if (res?.error) setError(res.error);
      else setSent(true);
    } catch {
      setError('default');
    } finally {
      setSending(false);
    }
  };

  const onTelegram = async (u: TelegramUser) => {
    setError(null);
    try {
      const res = await signIn('telegram', {
        ...Object.fromEntries(Object.entries(u).map(([k, v]) => [k, String(v)])),
        callbackUrl,
        redirect: false,
      });
      if (res?.error) setError('CredentialsSignin');
      else window.location.assign(safeCallbackPath(callbackUrl));
    } catch {
      setError('default');
    }
  };

  const none = !providers.email && !providers.google && !(providers.telegram && telegramBot);

  return (
    <Card className="flex flex-col gap-4 p-6" data-testid="signin-card">
      <div>
        <h1 className="text-2xl font-extrabold">{t('title')}</h1>
        <p className="text-sm text-muted-foreground">{t('subtitle')}</p>
      </div>
      {error ? (
        <p role="alert" data-testid="signin-error" className="text-sm text-destructive">
          {errText(error)}
        </p>
      ) : null}
      {none ? <p className="text-sm text-muted-foreground">{t('noProviders')}</p> : null}

      {providers.email ? (
        sent ? (
          <p role="status" data-testid="email-sent" className="text-sm text-success">
            {t('emailSent')}
          </p>
        ) : (
          <form onSubmit={submitEmail} className="flex flex-col gap-2" data-testid="email-form">
            <label className="flex flex-col gap-1 text-sm">
              <span className="font-semibold">{t('emailLabel')}</span>
              <Input
                type="email"
                required
                autoComplete="email"
                data-testid="email-input"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder={tc('emailPlaceholder')}
              />
            </label>
            <Button type="submit" disabled={sending} data-testid="email-submit">
              {sending ? t('emailSending') : t('emailSubmit')}
            </Button>
          </form>
        )
      ) : null}

      {providers.google ? (
        <Button
          variant="outline"
          onClick={() => signIn('google', { callbackUrl })}
          data-testid="google-signin"
        >
          {t('google')}
        </Button>
      ) : null}

      {providers.telegram && telegramBot ? (
        <TelegramWidget botUsername={telegramBot} onAuth={onTelegram} />
      ) : null}
      <p className="text-xs text-muted-foreground">{tc('freeToPlay')}</p>
    </Card>
  );
}
