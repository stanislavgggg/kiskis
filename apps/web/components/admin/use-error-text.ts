'use client';

import { useTranslations } from 'next-intl';
import { ERROR_CODES } from '@kiskis/shared';
import { AdminApiError } from '@/lib/admin/api';

/** error.code контракта → понятный текст (ключи `errors.codes.<CODE>`); без кодов и стектрейсов в UI. */
export function useErrorText() {
  const t = useTranslations('errors');
  return (e: unknown): string => {
    if (!(e instanceof AdminApiError)) return t('generic');
    if (e.code === 'NETWORK') return t('network');
    if (e.code === 'INTERNAL_ERROR' || (Object.values(ERROR_CODES) as string[]).includes(e.code))
      return t(`codes.${e.code}`);
    return t('generic');
  };
}
