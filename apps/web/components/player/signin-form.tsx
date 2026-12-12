'use client';

import { useEffect, useRef, useState } from 'react';
import { signIn } from 'next-auth/react';
import { useTranslations } from 'next-intl';
import { safeCallbackPath } from '@/lib/safe-callback';
import { Button } from '@/components/ui/button';
import Link from 'next/link';
import { Wordmark } from '@/components/brand/wordmark';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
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
  blocked,
  onBlockedClick,
}: {
  botUsername: string;
  onAuth: (u: TelegramUser) => void;
  blocked: boolean;
  onBlockedClick: () => void;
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
  // Виджет монтируется один раз; без согласия поверх него — прозрачный перехватчик клика.
  return (
    <div className="relative flex min-h-touch justify-center">
      <div
        ref={ref}
        data-testid="telegram-widget"
        className="flex justify-center"
        inert={blocked}
      />
      {blocked ? (
        <button
          type="button"
          tabIndex={-1}
          aria-hidden
          data-testid="telegram-blocker"
          className="absolute inset-0 cursor-pointer"
          onClick={onBlockedClick}
        />
      ) : null}
    </div>
  );
}

/**
 * Вход: email magic link, Google, Telegram Login (провайдеры включаются конфигом сервера).
 * Все способы требуют согласия 18+ / Terms & Rules; кнопки не disabled — без галочки показываем
 * инлайн-ошибку у чекбокса.
 */
export function SignInDialog({
  providers,
  telegramBot,
  callbackUrl,
  errorCode,
  onClose,
}: {
  providers: SignInProviders;
  telegramBot: string | null;
  callbackUrl: string;
  errorCode: string | null;
  onClose: () => void;
}) {
  const t = useTranslations('auth');
  const tc = useTranslations('common');
  const [email, setEmail] = useState('');
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(errorCode);
  const [consent, setConsent] = useState(false);
  const [consentError, setConsentError] = useState(false);
  const consentRef = useRef<HTMLInputElement>(null);

  const errText = (code: string | null) =>
    code ? (t.has(`errors.${code}`) ? t(`errors.${code}`) : t('errors.default')) : null;

  /** true — можно продолжать; иначе показали ошибку и вернули фокус на чекбокс. */
  const requireConsent = (): boolean => {
    if (consent) return true;
    setConsentError(true);
    consentRef.current?.focus();
    return false;
  };

  const submitEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!requireConsent()) return;
    if (!email.trim()) return;
    setSending(true);
    setError(null);
    try {
      const res = await signIn('nodemailer', { email: email.trim(), callbackUrl, redirect: false });
      if (res?.error) setError(res.error);
      else setSent(true);
    } catch {
      setError('network');
    } finally {
      setSending(false);
    }
  };

  const onTelegram = async (u: TelegramUser) => {
    if (!requireConsent()) return;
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
      setError('network');
    }
  };

  const hasTelegram = providers.telegram && !!telegramBot;
  const none = !providers.email && !providers.google && !hasTelegram;
  const hasAlt = providers.google || hasTelegram;

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        closeLabel={tc('close')}
        closeTestId="signin-close"
        closeClassName="right-0 top-0 h-12 w-12"
        overlayClassName="bg-background/80"
        data-testid="signin-card"
        className="gap-0 border-line p-0 md:max-w-md"
      >
        <div className="flex h-12 items-center border-b px-5 pr-14">
          <Wordmark name={tc('appName')} className="text-lg" />
        </div>
        <DialogHeader className="gap-2 border-b px-5 py-6">
          <DialogTitle className="text-[clamp(1.75rem,5vw,2rem)] font-extrabold leading-tight">
            {t('welcomeBack')}
            <span className="text-primary">.</span>
          </DialogTitle>
          <DialogDescription>{t('subtitle')}</DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-4 px-5 py-6">
          {error ? (
            <p role="alert" data-testid="signin-error" className="text-sm text-destructive">
              {errText(error)}
            </p>
          ) : null}
          {none ? <p className="text-sm text-muted-foreground">{t('noProviders')}</p> : null}

          {!none ? (
            <div className="flex flex-col gap-1">
              <label className="flex cursor-pointer items-start gap-3 text-sm">
                <input
                  ref={consentRef}
                  type="checkbox"
                  checked={consent}
                  onChange={(e) => {
                    setConsent(e.target.checked);
                    if (e.target.checked) setConsentError(false);
                  }}
                  aria-invalid={consentError}
                  aria-describedby={consentError ? 'consent-error' : undefined}
                  data-testid="consent-checkbox"
                  className="mt-0.5 h-5 w-5 shrink-0 rounded-none accent-primary"
                />
                <span>
                  {t.rich('consent', {
                    link: () => (
                      <Link href="/rules" className="text-primary underline underline-offset-4">
                        {t('consentLink')}
                      </Link>
                    ),
                  })}
                </span>
              </label>
              {consentError ? (
                <p
                  id="consent-error"
                  role="alert"
                  data-testid="consent-error"
                  className="pl-8 text-sm text-destructive"
                >
                  {t('consentRequired')}
                </p>
              ) : null}
            </div>
          ) : null}

          {providers.email ? (
            sent ? (
              <div className="flex flex-col gap-3">
                <p role="status" data-testid="email-sent" className="text-sm text-success">
                  {t('emailSent')}
                </p>
                <Button variant="secondary" onClick={onClose}>
                  {tc('close')}
                </Button>
              </div>
            ) : (
              <form onSubmit={submitEmail} className="flex flex-col gap-3" data-testid="email-form">
                <label className="flex flex-col gap-1 text-sm">
                  <span className="font-semibold">{t('emailLabel')}</span>
                  <Input
                    type="email"
                    required
                    autoComplete="email"
                    data-testid="email-input"
                    className="text-base md:text-sm"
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

          {providers.email && hasAlt ? (
            <div className="flex items-center gap-3 text-sm text-muted-foreground" aria-hidden>
              <span className="h-px flex-1 bg-line" />
              <span>{t('or')}</span>
              <span className="h-px flex-1 bg-line" />
            </div>
          ) : null}

          {providers.google ? (
            <Button
              variant="secondary"
              onClick={() => {
                if (requireConsent()) void signIn('google', { callbackUrl });
              }}
              data-testid="google-signin"
            >
              {t('google')}
            </Button>
          ) : null}

          {hasTelegram ? (
            <TelegramWidget
              botUsername={telegramBot}
              onAuth={onTelegram}
              blocked={!consent}
              onBlockedClick={requireConsent}
            />
          ) : null}
        </div>

        <p className="border-t px-5 py-4 text-center text-xs text-muted-foreground">
          {t('footnote')}
        </p>
      </DialogContent>
    </Dialog>
  );
}
