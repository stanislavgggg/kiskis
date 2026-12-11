import { enabledAuthProviders, loadAuthEnv } from '@kiskis/shared';
import { safeCallbackPath } from '@/lib/safe-callback';
import { SignInForm, type SignInProviders } from '@/components/player/signin-form';

// Провайдеры зависят от env рантайма — не пререндерим на сборке.
export const dynamic = 'force-dynamic';

function providers(): SignInProviders {
  try {
    return enabledAuthProviders(loadAuthEnv());
  } catch {
    return { email: false, google: false, telegram: false };
  }
}

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ callbackUrl?: string; error?: string }>;
}) {
  const sp = await searchParams;
  return (
    <SignInForm
      providers={providers()}
      telegramBot={process.env.NEXT_PUBLIC_TELEGRAM_BOT_USERNAME || null}
      callbackUrl={safeCallbackPath(sp.callbackUrl)}
      errorCode={sp.error ?? null}
    />
  );
}
