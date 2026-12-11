# Один образ для сервисов web и worker (команда запуска задаётся railway.*.json). Секретов в образе нет.
FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/* \
  && corepack enable
WORKDIR /app
COPY . .
RUN pnpm install --frozen-lockfile && pnpm db:generate
# Для сборки нужны только заглушки: значения читаются в рантайме (instrumentation / Route Handlers).
RUN APP_ENV=production DATABASE_URL=postgresql://build:build@localhost:5432/build REDIS_URL=redis://localhost:6379 \
  pnpm build
ENV NODE_ENV=production
# Не от root. Каталог загрузок по умолчанию (./.uploads) создаётся в /app и принадлежит node.
# Для смонтированного Railway Volume задайте RAILWAY_RUN_UID=0 или UPLOADS_DIR на том с правами для uid 1000 (см. docs/DEPLOY.md).
RUN mkdir -p /app/.uploads && chown -R node:node /app
USER node
EXPOSE 3000
CMD ["pnpm", "--filter", "@kiskis/web", "start"]
