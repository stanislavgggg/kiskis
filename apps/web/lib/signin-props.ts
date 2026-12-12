import { enabledAuthProviders, loadAuthEnv } from '@kiskis/shared';
import { safeCallbackPath } from '@/lib/safe-callback';
import type { SignInProviders } from '@/components/player/signin-form';

function providers(): SignInProviders {
  try {
    return enabledAuthProviders(loadAuthEnv());
  } catch {
    return { email: false, google: false, telegram: false };
  }
}

/** Серверные пропсы модалки входа (провайдеры зависят от env рантайма). */
export function signInProps(sp: { callbackUrl?: string; error?: string }) {
  return {
    providers: providers(),
    telegramBot: process.env.NEXT_PUBLIC_TELEGRAM_BOT_USERNAME || null,
    callbackUrl: safeCallbackPath(sp.callbackUrl),
    errorCode: sp.error ?? null,
  };
}
