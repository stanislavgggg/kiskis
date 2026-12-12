'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';

/** Текст согласия 18+ со ссылкой на /rules (внутри <label> — клик по ссылке не переключает чекбокс). */
export function ConsentText() {
  const t = useTranslations('auth');
  return (
    <>
      {t.rich('consent', {
        link: (chunks) => (
          <Link href="/rules" className="text-primary underline underline-offset-4">
            {chunks}
          </Link>
        ),
      })}
    </>
  );
}
