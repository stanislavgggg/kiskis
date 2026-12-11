import { notFound } from 'next/navigation';
import { isDevToolsEnabled } from '@kiskis/shared';
import { DevUiDemo } from '@/components/brand/dev-ui-demo';

// Витрина — fail-closed: только APP_ENV = development|staging|preview.
export const dynamic = 'force-dynamic';

export default function DevUiPage() {
  if (!isDevToolsEnabled(process.env.APP_ENV)) notFound();
  return (
    <main className="mx-auto w-full max-w-screen-md px-4 py-8 md:px-6">
      <DevUiDemo nowIso={new Date().toISOString()} />
    </main>
  );
}
