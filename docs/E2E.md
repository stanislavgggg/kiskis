# E2E (Playwright) — запуск и секреты

Набор: `e2e/` (сценарии E2E-01…E2E-12 из `docs/QA_CHECKLIST.md`, контур 2). Проекты: `desktop` (Desktop Chrome) и `mobile` (Pixel 7). Данные и время — только через staging-симулятор (`seed`, `clock`, `matches/:id/result`, `login-as`); каждый тест начинает с `seed`. Тесты выполняются последовательно (`workers: 1`): окружение одно.

## Переменные
| Переменная | Назначение |
|---|---|
| `E2E_BASE_URL` | URL preview/staging (обязательно) |
| `E2E_ADMIN_COOKIE` | cookie админа `name=value`; в CI выпускается шагом `Mint admin session cookie` из `E2E_AUTH_SECRET` + `E2E_ADMIN_USER_ID` (`e2e/scripts/mint-admin-cookie.mjs`) |
| `E2E_TELEGRAM_BOT_TOKEN` | = `AUTH_TELEGRAM_BOT_TOKEN` окружения. Без него E2E-01/05/06 **явно** пропускаются с аннотацией `blocked-by-env` (видна в HTML/junit-отчёте; CI печатает `::warning::`), молчаливого skip нет |

GitHub Secrets (заводит Owner): `E2E_AUTH_SECRET` (= `AUTH_SECRET` окружения), `E2E_ADMIN_USER_ID` (id админа из `BOOTSTRAP_ADMIN_EMAIL`), `E2E_TELEGRAM_BOT_TOKEN`.

## Локально
```bash
export E2E_BASE_URL=https://<preview>
export E2E_ADMIN_COOKIE=$(cd apps/web && E2E_AUTH_SECRET=… E2E_ADMIN_USER_ID=… node --input-type=module < ../../e2e/scripts/mint-admin-cookie.mjs)
pnpm exec playwright install chromium
pnpm exec playwright test --config e2e/playwright.config.ts --project=mobile
```
Артефакты: `e2e/playwright-report` (HTML), `e2e/test-results` (трейсы `trace.zip`, скриншоты при падении, `junit.xml`).
