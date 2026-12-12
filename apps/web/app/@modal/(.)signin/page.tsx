import { SignInModal } from '@/components/player/signin-modal';
import { signInProps } from '@/lib/signin-props';

export const dynamic = 'force-dynamic';

/** Перехваченный /signin: модалка поверх текущей (размытой) страницы. */
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ callbackUrl?: string; error?: string }>;
}) {
  return <SignInModal intercepted {...signInProps(await searchParams)} />;
}
