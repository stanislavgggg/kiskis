import createNextIntlPlugin from 'next-intl/plugin';
import type { NextConfig } from 'next';

const withNextIntl = createNextIntlPlugin('./i18n/request.ts');

const nextConfig: NextConfig = {
  transpilePackages: ['@kiskis/shared', '@kiskis/db', '@kiskis/engine'],
  serverExternalPackages: ['@prisma/client', 'bullmq', 'ioredis'],
  webpack: (config, { isServer, webpack }) => {
    // Клиентский бандл импортирует Zod-схемы из барреля @kiskis/shared, куда входит серверный telegram.ts
    // (node:crypto). В браузере он не используется — отключаем модуль, чтобы сборка не падала.
    if (!isServer) {
      config.plugins.push(
        new webpack.NormalModuleReplacementPlugin(/^node:crypto$/, (r: { request: string }) => {
          r.request = 'crypto';
        }),
      );
      config.resolve = config.resolve ?? {};
      config.resolve.fallback = { ...config.resolve.fallback, crypto: false };
    }
    return config;
  },
};

export default withNextIntl(nextConfig);
