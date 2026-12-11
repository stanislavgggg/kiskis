# Деплой LastPick на Railway (staging и PR Preview)

Секреты в репозиторий **не коммитятся** (AGENTS.md §11): все значения ниже заводятся только в Railway (Variables) и GitHub (Secrets).

## 1. Состав проекта Railway

| Сервис | Откуда | Конфиг | Запуск |
|---|---|---|---|
| `web` | этот репозиторий (GitHub) | `deploy/railway.web.json` | `pnpm --filter @kiskis/web start` (Next.js, `PORT` задаёт Railway) |
| `worker` | этот же репозиторий | `deploy/railway.worker.json` | `node apps/worker/dist/index.js` (BullMQ: tick + sync) |
| `Postgres` | плагин Railway | — | — |
| `Redis` | плагин Railway | — | — |

Оба сервиса собираются одним `Dockerfile` из корня (Node 22, pnpm по `packageManager`, `prisma generate`, `pnpm build`).

**Как подключить конфиг.** Для каждого сервиса: *Settings → Config-as-code → Railway Config File* — путь `/deploy/railway.web.json` (web) и `/deploy/railway.worker.json` (worker). Builder (Dockerfile) подхватится из файла.

**Миграции и первый админ.** У `web` в конфиге `preDeployCommand`: `pnpm db:migrate:deploy` (`prisma migrate deploy`) → `pnpm bootstrap:admin`. Релиз не стартует, если миграция упала. `worker` миграции не запускает (стартует параллельно с web; схема обратно совместима в рамках одного релиза — при несовместимой миграции передеплой worker после web).

## 2. Переменные окружения

Задавайте в **окружении**, а не в сервисе, где возможно (Railway shared variables), либо одинаково в `web` и `worker`.

| Переменная | web | worker | Значение |
|---|:-:|:-:|---|
| `APP_ENV` | ✔ | ✔ | **Обязателен.** `staging` / `preview` / `production` / `development`. Без значения приложение не стартует (fail-fast `loadConfig`). `staging` (staging-окружение) и `preview` (PR-окружения) включают симулятор и fake-провайдер; остальные значения — выключают (fail-closed). **Никогда** не ставить `staging`/`preview` в production |
| `DATABASE_URL` | ✔ | ✔ | `${{Postgres.DATABASE_URL}}` |
| `REDIS_URL` | ✔ | ✔ | `${{Redis.REDIS_URL}}` |
| `AUTH_SECRET` | ✔ | — | случайная строка ≥ 16 символов (`openssl rand -base64 32`), уникальная для каждого окружения |
| `BOOTSTRAP_ADMIN_EMAIL` | ✔ | — | email первого админа (назначается при каждом релизе, идемпотентно; пусто — пропуск). Вход — magic link на этот email |
| `EMAIL_SERVER`, `EMAIL_FROM` | ✔ | — | SMTP для magic link (без них email-вход выключен → админ не войдёт; для E2E используйте `login-as`) |
| `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET` | ✔ | — | OAuth Google (опционально) |
| `AUTH_TELEGRAM_BOT_TOKEN` | ✔ | — | токен бота для Telegram Login (опционально) |
| `API_SPORTS_KEY` | ✔ | ✔ | **только production**. На staging/preview не нужен: работает `FakeSportsProvider`, реальный API-Sports не вызывается |
| `UPLOADS_DIR` | ✔ | — | путь тома для логотипов (по умолчанию `./.uploads`); для постоянного хранения подключите Railway Volume. Контейнер работает от пользователя `node` (uid 1000): если том смонтирован с владельцем root, задайте `RAILWAY_RUN_UID=0` или смените владельца тома |
| `S3_BUCKET`, `S3_REGION`, `S3_ENDPOINT`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_PUBLIC_BASE_URL`, `S3_FORCE_PATH_STYLE` | ✔ | — | вместо тома — S3-совместимое хранилище (опционально; при `S3_BUCKET` остальные ключи обязательны) |

Что должен предоставить Owner (в репозитории их нет и не будет): доступ/токен Railway для привязки проекта, `AUTH_SECRET`, `EMAIL_SERVER`/`EMAIL_FROM`, OAuth-ключи Google, токен Telegram-бота, `API_SPORTS_KEY` (только для production), `BOOTSTRAP_ADMIN_EMAIL`.

## 3. Staging

1. Создать проект Railway из GitHub-репозитория, окружение `staging`; ветка деплоя — `main`.
2. Добавить плагины Postgres и Redis; сервисы `web` и `worker` (оба из репозитория, конфиги из п. 1).
3. Задать переменные из п. 2 с `APP_ENV=staging`.
4. Для `web` сгенерировать публичный домен (*Settings → Networking → Generate Domain*). Healthcheck — `GET /api/health`.
5. Проверка: `GET <домен>/api/health` → `{"ok":true}`; после входа админом `POST /api/staging/simulator/seed` → 200.

## 4. PR Preview Environments

1. Railway → *Project Settings → Environments → Enable PR Environments* (требует подключённого GitHub-репозитория и прав GitHub App на репозиторий).
2. Окружение PR создаётся как копия базового (`staging`): те же сервисы, **свои** Postgres и Redis (данные staging не наследуются), миграции применяются при первом деплое.
3. Переменные копируются из базового окружения. Задайте для PR-окружений `APP_ENV=preview` (*Environment → Variables → переопределение*: можно хранить `APP_ENV=preview` в шаблоне PR-окружений) либо оставьте `staging` — симулятор работает в обоих случаях.
4. Для PR-окружений обязательны `AUTH_SECRET` и `BOOTSTRAP_ADMIN_EMAIL` (иначе E2E не получит админа). Рекомендуется ссылочный синтаксис `${{shared.…}}` для общих значений.
5. URL preview Railway публикует в статусе деплоя PR; E2E/Backend QA берут его оттуда (Gate 3).

## 5. Как QA пользуется симулятором

Все пути — `/api/staging/simulator/*` (API_CONTRACT §7), только админ, только `APP_ENV=staging|preview` (иначе 404 до проверки сессии).

```text
POST /api/staging/simulator/seed                 → фиксированный набор, Clock = 2027-03-10T12:00:00Z
POST /api/staging/simulator/clock {"shiftSeconds":10800}   → +3 ч и tick воркера
POST /api/staging/simulator/matches/:id/result   → исход через override/cancel (аудит meta.via="simulator")
POST /api/staging/simulator/rounds/:roundId/settle
PUT  /api/staging/simulator/provider/fixtures/:externalId + POST .../provider/sync
POST /api/staging/simulator/login-as {"userId":…} → cookie сессии не-админа (для E2E)
```

> `login-as` **перезаписывает** cookie сессии текущего админа. Чтобы вернуться в админку, нужно войти заново (magic link / Google).

Как получить сессию админа для QA: email magic link на `BOOTSTRAP_ADMIN_EMAIL` (нужен `EMAIL_SERVER`) или Google-вход этим же email.

## 6. Production

В production: `APP_ENV=production`, `API_SPORTS_KEY` задан, симулятор отвечает 404, fake-провайдер не регистрируется, `OffsetClock` не создаётся.
