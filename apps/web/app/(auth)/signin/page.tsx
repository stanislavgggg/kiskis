import { PlayerShell } from '@/components/layout/player-shell';
import { SignInModal } from '@/components/player/signin-modal';
import { signInProps } from '@/lib/signin-props';

// Провайдеры зависят от env рантайма — не пререндерим на сборке.
export const dynamic = 'force-dynamic';

/** Прямой заход на /signin: та же модалка поверх размытого фона (оболочка приложения). */
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ callbackUrl?: string; error?: string }>;
}) {
  return (
    <>
      <div aria-hidden className="pointer-events-none select-none">
        <PlayerShell>
          <div className="min-h-[60vh]" />
        </PlayerShell>
      </div>
      <SignInModal intercepted={false} {...signInProps(await searchParams)} />
    </>
  );
}
