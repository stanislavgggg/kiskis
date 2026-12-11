import { getTranslations } from 'next-intl/server';
import { EmptyState } from '@/components/brand/empty-state';

/** Пустая страница-заглушка: заголовок + EmptyState. Ключи — namespace.title / emptyTitle / emptyBody. */
export async function PageStub({ ns }: { ns: string }) {
  const t = await getTranslations(ns);
  const emptyBody = t.has('emptyBody') ? t('emptyBody') : undefined;
  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-3xl font-extrabold">{t('title')}</h1>
      <EmptyState title={t('emptyTitle')} body={emptyBody} />
    </div>
  );
}
