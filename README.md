# LastPick (kiskis)

Free-to-play игра-прогноз на выбывание. Правила — `AGENTS.md`, `docs/SPEC.md`.

## Структура

- `apps/web` — Next.js (App Router, Tailwind, shadcn/ui, next-intl `messages/en.json`)
- `apps/worker` — Node + BullMQ (очередь `tick`, пока заглушка)
- `packages/shared` — Zod-конфиг, `Clock` (`SystemClock`, `OffsetClock`), общие типы
- `packages/db` — Prisma Client (схема: `prisma/schema.prisma`)

## Локальный запуск

Нужны Node ≥ 20, pnpm 12, Docker.

```bash
cp .env.example .env        # заполните значения (POSTGRES_USER, POSTGRES_PASSWORD, DATABASE_URL, REDIS_URL, APP_ENV)
docker compose --env-file .env up -d   # Postgres + Redis
pnpm install
pnpm db:generate
pnpm db:migrate:deploy
pnpm --filter @kiskis/web dev          # веб
pnpm --filter @kiskis/worker dev       # воркер
```

`.env.example` содержит дополнительно `POSTGRES_USER`/`POSTGRES_PASSWORD` для docker-compose.

## Проверки (как в CI)

```bash
pnpm typecheck && pnpm lint && pnpm test && pnpm build
```

Секреты в репозиторий не коммитятся (AGENTS.md §11).
