import type { ReactNode } from 'react';
import { Inter } from 'next/font/google';
import { NextIntlClientProvider } from 'next-intl';
import { getLocale } from 'next-intl/server';
import { Toaster } from '@/components/ui/toast';
import './globals.css';

// Inter с осью opsz = «Inter Display» на крупных кеглях (font-optical-sizing: auto в globals.css).
const sans = Inter({
  subsets: ['latin'],
  display: 'swap',
  variable: '--font-sans',
  axes: ['opsz'],
});

export default async function RootLayout({
  children,
  modal,
}: {
  children: ReactNode;
  modal: ReactNode;
}) {
  const locale = await getLocale();
  return (
    <html lang={locale} className={`dark ${sans.variable}`}>
      <body>
        <NextIntlClientProvider>
          {children}
          {modal}
          <Toaster />
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
