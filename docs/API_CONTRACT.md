# docs/API_CONTRACT.md — базовый контракт API

Статус: **черновик Day 0**. Владелец: Architect / Spec-Keeper — единственный, кто меняет контракт (через PR на спеку).
Backend реализует, Frontend интегрируется строго по контракту (не придумывает эндпоинты), QA пишет проверки по нему.

## Общие правила
- Next.js Route Handlers под префиксом `/api`. JSON, UTF-8. Даты — ISO 8601 в UTC.
- Все тела запросов и query-параметры валидируются Zod. Общие типы запросов/ответов — в `packages/shared`.
- Аутентификация — сессия Auth.js / Better Auth (httpOnly cookie). Админ-эндпоинты требуют `role = ADMIN`.
- Время сервера берётся через `Clock` (для симулятора).

### Формат ошибки
```json
{ "error": { "code": "ROUND_LOCKED", "message": "Predictions are closed for this round" } }
```

| HTTP | Когда |
|---|---|
| 400 | Невалидное тело / query (Zod), некорректный `skillScore` |
| 401 | Не авторизован |
| 403 | Нет прав (чужие данные, не админ) или игрок `isBanned` |
| 404 | Объект не найден или симулятор выключен |
| 409 | Конфликт состояния (повторная отметка PAID, дубль кода трекинг-ссылки, недопустимый переход статуса) |
| 422 | Прогноз после `lockAt`, игрок выбыл, матч не в этом раунде |

## 1. Auth
Реализуется библиотекой (email, Google, Telegram Login).

| Метод | Путь | Описание |
|---|---|---|
| * | `/api/auth/*` | Хендлеры Auth.js / Better Auth |
| GET | `/api/me` | Текущий пользователь: `id, email, role, walletAddress, isBanned, qualifiedAt`, его участия |
| PATCH | `/api/me` | Обновить `walletAddress` |

При регистрации: если есть cookie трекинг-кода (см. §6), ставится `User.trackingLinkId` и `registrations + 1` у ссылки.

## 2. Tournaments / Rounds (игрок)

| Метод | Путь | Описание |
|---|---|---|
| GET | `/api/tournaments` | Список турниров со статусами OPEN / RUNNING / FINISHED |
| GET | `/api/tournaments/:id` | Турнир + раунды + матчи (команды, логотипы, `startsAt`, статус, `winner`) |
| POST | `/api/tournaments/:id/join` | Вступить: создаёт `Entry` (ALIVE). 409, если уже участвует или уже есть другой активный турнир; 403, если забанен |
| GET | `/api/tournaments/:id/me` | Моё участие: `Entry.status`, `eliminatedInRound`, мои прогнозы |

## 3. Predictions

| Метод | Путь | Тело | Описание |
|---|---|---|---|
| PUT | `/api/rounds/:roundId/predictions` | `{ "predictions": [{ "matchId": "...", "pick": "HOME" \| "DRAW" \| "AWAY", "skillScore": "2-0"? }] }` | Сохранить/изменить прогнозы на матчи раунда до `lockAt` |

Правила:
- До `lockAt` — 200; после `lockAt` — 422 `ROUND_LOCKED`, в БД ничего не меняется.
- Повторная отправка того же прогноза идемпотентна (одна запись `Prediction` на `(entryId, matchId)`).
- Изменение прогноза до `lockAt` — разрешено (предложение, подтвердить в SPEC).
- `skillScore` опционален; мусорное значение — 400.
- Забаненный — 403; выбывший — 422; не участник — 403.
- На втором прогнозе пользователя (за всё время) ставится `User.qualifiedAt` и `qualifiedCount + 1` у его трекинг-ссылки, ровно один раз.

## 4. Leaderboard

| Метод | Путь | Описание |
|---|---|---|
| GET | `/api/tournaments/:id/leaderboard` | Позиции: игрок (публичное имя), угаданные прогнозы, пройденные раунды, `status` (ALIVE / ELIMINATED / WINNER); `aliveCount` / `totalCount` |

## 5. Tracking Links (публичная часть)

| Метод | Путь | Описание |
|---|---|---|
| GET | `/r/:code` | Не API: ставит cookie посетителя и трекинг-кода, `clicks + 1` только для нового посетителя этой ссылки, редирект на лендинг/регистрацию. Неизвестный код — редирект без учёта |

## 6. Admin CRUD

Все пути под `/api/admin/*`, только `role = ADMIN`.

### Dashboard
| Метод | Путь | Ответ |
|---|---|---|
| GET | `/api/admin/dashboard` | `{ totalUsers, activeTournaments, todaysFixtures, pendingResults }` |

### Tournaments & Rounds
| Метод | Путь | Описание |
|---|---|---|
| GET / POST | `/api/admin/tournaments` | Список / создать (`name`, `sport`, `prizePool`, `startAt`, `endAt`; `slug` генерируется из `name`) |
| GET / PATCH / DELETE | `/api/admin/tournaments/:id` | Чтение / изменение / удаление (удаление только в DRAFT) |
| POST | `/api/admin/tournaments/:id/status` | `{ "status": "OPEN" \| "RUNNING" \| "FINISHED" }` |
| GET / POST | `/api/admin/tournaments/:id/rounds` | Раунды / создать слот (`index`, `lockAt`) |
| PATCH | `/api/admin/rounds/:roundId` | Изменить `lockAt`; перенести раунд (`{ "postpone": true }`) |
| PUT | `/api/admin/rounds/:roundId/matches` | `{ "matchIds": [...] }` — состав матчей раунда |

### Matches + Manual Form
| Метод | Путь | Описание |
|---|---|---|
| GET | `/api/admin/matches` | Мастер-таблица (фильтры: дата, лига, source, status) |
| POST | `/api/admin/matches` | **Ручное создание**: `league`, `home`, `away`, `startsAt`, `homeLogoUrl?`, `awayLogoUrl?`; `source = MANUAL` |
| POST | `/api/admin/uploads/logo` | Загрузка логотипа (multipart), ответ `{ "url": "..." }` |
| POST | `/api/admin/matches/import` | Импорт из `SportsProvider`; повторный импорт не создаёт дублей (`provider + externalId`) |
| PATCH | `/api/admin/matches/:id` | Правка полей матча |
| POST | `/api/admin/matches/:id/cancel` | `status = CANCELLED`; никто не выбывает из-за матча; раунд помечается `needsAdminDecision`, если отменены все матчи |
| POST | `/api/admin/matches/:id/override` | `{ "status"?: "SCHEDULED" \| "LIVE" \| "FINISHED", "winner"?: "HOME" \| "DRAW" \| "AWAY" }` — ручной результат или повторная активация; пишет `overriddenBy` и `overriddenAt`; пересчёт затронутого раунда выполняется один раз |

### Users
| Метод | Путь | Описание |
|---|---|---|
| GET | `/api/admin/users` | Email, кошелёк, `lastIp`, `deviceHash`, `isBanned`, `multiAccountFlag` (совпадение IP или deviceHash с другим аккаунтом) |
| POST | `/api/admin/users/:id/ban` | `isBanned = true`, действует мгновенно |
| POST | `/api/admin/users/:id/unban` | `isBanned = false` |

### Payouts Queue
| Метод | Путь | Описание |
|---|---|---|
| GET | `/api/admin/payouts` | Очередь: email, `walletAddress`, `amount`, `status`, `paidAt` |
| POST | `/api/admin/payouts/:id/mark-paid` | PENDING → PAID, `paidAt = now`. Повторно — 409. Забаненный победитель — 409 `USER_BANNED` |

Создание выплаты: при определении победителя система создаёт `Payout` (PENDING) после того, как победитель указал кошелёк; забаненному выплата не создаётся.

### Tracking Links
| Метод | Путь | Описание |
|---|---|---|
| GET / POST | `/api/admin/tracking-links` | Список (campaign, URL, clicks, registrations, qualifiedCount) / создать (`campaign`, `code?` — иначе генерируется) |
| PATCH / DELETE | `/api/admin/tracking-links/:id` | Изменить campaign / удалить (удаление — только без регистраций) |

## 7. Staging Simulator (только для QA)
Доступен **только** при `APP_ENV=staging` или `APP_ENV=preview` и только админу; в production все пути отвечают 404.

| Метод | Путь | Описание |
|---|---|---|
| POST | `/api/staging/simulator/clock` | `{ "now": "ISO" }` или `{ "shiftSeconds": 3600 }` — сдвинуть/задать время `Clock` |
| POST | `/api/staging/simulator/clock/reset` | Вернуть реальное время |
| POST | `/api/staging/simulator/matches/:id/result` | `{ "status": "FINISHED" \| "CANCELLED", "winner"?: "HOME" \| "DRAW" \| "AWAY" }` — принудительный исход |
| POST | `/api/staging/simulator/rounds/:roundId/settle` | Запустить расчёт раунда (проверка идемпотентности повторным вызовом) |
| POST | `/api/staging/simulator/seed` | Пересоздать тестовые данные (турнир, раунды, матчи, игроки, админ, трекинг-ссылка) |

## 8. Фоновые задачи (worker, не HTTP)
- Синк матчей из `SportsProvider`.
- Закрытие приёма прогнозов в `lockAt` (раунд → LOCKED).
- Расчёт раунда после завершения всех его матчей (раунд → SETTLED, выбывание). Все задачи идемпотентны.
