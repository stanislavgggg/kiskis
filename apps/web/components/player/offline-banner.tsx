'use client';

import { WifiOff } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useOnline } from '@/lib/api/use-now';

export function OfflineBanner() {
  const t = useTranslations('common');
  const online = useOnline();
  if (online) return null;
  return (
    <div
      role="status"
      data-testid="offline-banner"
      className="flex items-center gap-2 rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-sm text-warning"
    >
      <WifiOff aria-hidden className="h-4 w-4" />
      {t('offlineBanner')}
    </div>
  );
}
