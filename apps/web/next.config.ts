import createNextIntlPlugin from 'next-intl/plugin';
import type { NextConfig } from 'next';

const withNextIntl = createNextIntlPlugin('./i18n/request.ts');

const nextConfig: NextConfig = {
  transpilePackages: ['@kiskis/shared', '@kiskis/db', '@kiskis/engine'],
  serverExternalPackages: ['@prisma/client', 'bullmq', 'ioredis'],
};

export default withNextIntl(nextConfig);
