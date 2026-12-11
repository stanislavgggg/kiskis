import type { ReactNode } from 'react';
import { getTranslations } from 'next-intl/server';
import { Wordmark } from '@/components/brand/wordmark';

export default async function AuthLayout({ children }: { children: ReactNode }) {
  const t = await getTranslations('common');
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-md flex-col justify-center gap-6 px-4 py-10">
      <div className="flex justify-center">
        <Wordmark name={t('appName')} />
      </div>
      {children}
    </main>
  );
}
