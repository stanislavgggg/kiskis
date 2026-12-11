import { notFound } from 'next/navigation';
import { DevUiDemo } from '@/components/brand/dev-ui-demo';

// Витрина доступна только вне production.
export const dynamic = 'force-dynamic';

export default function DevUiPage() {
  if (process.env.APP_ENV === 'production') notFound();
  return (
    <main className="mx-auto w-full max-w-screen-md px-4 py-8 md:px-6">
      <DevUiDemo nowIso={new Date().toISOString()} />
    </main>
  );
}
