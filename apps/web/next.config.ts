import createNextIntlPlugin from 'next-intl/plugin';
import type { NextConfig } from 'next';

const withNextIntl = createNextIntlPlugin('./i18n/request.ts');

const nextConfig: NextConfig = {
  transpilePackages: ['@kiskis/shared', '@kiskis/db'],
  serverExternalPackages: ['@prisma/client'],
};

export default withNextIntl(nextConfig);
