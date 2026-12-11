# docs/API_CONTRACT.md — базовый контракт API

Статус: **Gate 0: технические правки GGG-4 + решения Owner из GGG-1** (SPEC §7). Владелец: Architect / Spec-Keeper — единственный, кто меняет контракт (через PR на спеку).
Backend реализует, Frontend интегрируется строго по контракту (не придумывает эндпоинты), QA пишет проверки по нему.
Пометка **⏳ Owner** — правило зависит от открытого решения (список «ждёт Owner» в SPEC §9); до решения не реализуется «по догадке».

## Общие правила
- Next.js Route Handlers под префиксом `/api`. JSON, UTF-8. Даты — ISO 8601 в UTC.
- Все тела запросов и query-параметры валидируются Zod. Общие типы запросов/ответов — в `packages/shared`.
- Аутентификация — сессия Auth.js / Better Auth (httpOnly cookie). Админ-эндпоинты требуют `role = ADMIN`.
- `role` и `isBanned` проверяются **по БД на каждом запросе**, а не из содержимого сессии/JWT — бан и снятие роли действуют мгновенно.
- Время сервера берётся только через `Clock` (для симулятора). Любое сравнение с `lockAt` — `Clock.now()`, не системное время и не только `Round.status`.
- Списки (`GET` админки, матчи, пользователи, лидерборд) — пагинация `?limit=` (по умолчанию 50, максимум 200) и `?cursor=`; ответ `{ "items": [...], "nextCursor": "..." | null }`.
- Ответы публичных и игровых эндпоинтов **никогда** не содержат `email`, `walletAddress`, `lastIp`, `deviceHash` других пользователей.

### Формат ошибки
```json
{ "error": { "code": "ROUND_LOCKED", "message": "Predictions are closed for this round" } }
```

| HTTP | Когда |
|---|---|
| 400 | Невалидное тело / query (Zod), некорректный `skillScore` |
| 401 | Не авторизован |
| 403 | Нет прав (чужие данные, не админ, не участник) или игрок `isBanned` |
| 404 | Объект не найден (в т.ч. турнир в `DRAFT` для игрока — и чтение, и `join`) или симулятор выключен |
| 409 | Конфликт состояния (повторная отметка PAID, выплата забаненному, дубль кода трекинг-ссылки, недопустимый переход статуса, уже участвует, правка раунда не в `PENDING`) |
| 422 | Прогноз после `lockAt`, игрок выбыл, матч не в этом раунде / отменён, исход недопустим для вида спорта, нарушен инвариант `lockAt` или вида спорта |

### Коды ошибок (`error.code`, константы в `packages/shared`)
| Код | HTTP | Где |
|---|---|---|
| `VALIDATION_ERROR` | 400 | Любой Zod-отказ, в т.ч. `skillScore` |
| `UNAUTHENTICATED` | 401 | Нет сессии |
| `FORBIDDEN` | 403 | Не админ / чужие данные |
| `USER_BANNED` | 403 | Забаненный игрок: прогноз, вступление в турнир |
| `NOT_PARTICIPANT` | 403 | Прогноз без `Entry` в турнире раунда |
| `NOT_FOUND` | 404 | Объект не найден / симулятор выключен |
| `ALREADY_JOINED` | 409 | Повторное вступление в тот же турнир |
| `ACTIVE_TOURNAMENT_EXISTS` | 409 | Уже есть другой активный турнир (определение «активного» — ⏳ Owner) |
| `TOURNAMENT_NOT_OPEN` | 409 | Вступление в турнир в статусе `RUNNING` / `FINISHED` (`DRAFT` — 404 `NOT_FOUND`) |
| `INVALID_STATUS_TRANSITION` | 409 | Переход статуса турнира/раунда/выплаты вне разрешённого графа |
| `ALREADY_PAID` | 409 | Повторная отметка `PAID` |
| `PAYOUT_USER_BANNED` | 409 | Отметка `PAID` для забаненного победителя |
| `DUPLICATE_CODE` | 409 | Код трекинг-ссылки уже занят |
| `TRACKING_LINK_IN_USE` | 409 | Удаление ссылки с регистрациями |
| `ROUND_NOT_EDITABLE` | 409 | Админ меняет `lockAt` или состав матчей раунда в статусе `LOCKED` / `SETTLED` |
| `ROUND_LOCKED` | 422 | Прогноз при `Clock.now() >= lockAt` (только игровой эндпоинт прогнозов) |
| `ENTRY_ELIMINATED` | 422 | Прогноз выбывшего игрока |
| `MATCH_NOT_IN_ROUND` | 422 | `matchId` не принадлежит раунду |
| `MATCH_NOT_PREDICTABLE` | 422 | Прогноз на матч в статусе `CANCELLED` / `FINISHED` |
| `LOCK_AFTER_KICKOFF` | 422 | `lockAt` позже `startsAt` самого раннего матча раунда |
| `PICK_NOT_ALLOWED` | 422 | `pick = DRAW` на матч `BASKETBALL` (SPEC §2.3) |
| `SPORT_MISMATCH` | 422 | Матч другого вида спорта добавляется в раунд турнира |

## 1. Auth
Реализуется библиотекой (email, Google, Telegram Login). Таблицы адаптера библиотеки (`Account`, `Session`, …) добавляются в схему отдельным PR Architect после выбора библиотеки. `User.email` nullable: Telegram Login email не передаёт.

| Метод | Путь | Описание |
|---|---|---|
| * | `/api/auth/*` | Хендлеры Auth.js / Better Auth |
| GET | `/api/me` | Текущий пользователь: `id, email, role, walletAddress, isBanned, qualifiedAt`, `trackingLink: { code } \| null`, его участия (`tournamentId, status, eliminatedInRound`), его выплаты (`tournamentId, amount, status, paidAt`) — для экрана Profile / Wallet |
| PATCH | `/api/me` | Обновить `walletAddress` (формат валидирует Zod). Уже созданный `Payout` хранит снимок кошелька и этим запросом не меняется |

При регистрации: если есть cookie трекинг-кода (см. §5), ставится `User.trackingLinkId` и `registrations + 1` у ссылки (ровно один раз на пользователя).

## 2. Tournaments / Rounds (игрок)

| Метод | Путь | Описание |
|---|---|---|
| GET | `/api/tournaments` | Список турниров со статусами OPEN / RUNNING / FINISHED (`DRAFT` не отдаётся). В элементе: `id, slug, name, sport, prizePool, status, startAt, endAt, aliveCount, totalCount, currentRound: { id, index, lockAt, status } \| null` |
| GET | `/api/tournaments/:id` | Турнир + раунды + матчи (`sport`, лига, команды, логотипы, `startsAt`, статус, `winner`), `aliveCount`, `currentRound`. `DRAFT` — 404. Чужие прогнозы не отдаются |
| POST | `/api/tournaments/:id/join` | Вступить: создаёт `Entry` (ALIVE). Только при статусе `OPEN`: `DRAFT` — 404 `NOT_FOUND` (игрок его не видит), `RUNNING` / `FINISHED` — 409 `TOURNAMENT_NOT_OPEN`. 409 `ALREADY_JOINED` / `ACTIVE_TOURNAMENT_EXISTS`; 403 `USER_BANNED` |
| GET | `/api/tournaments/:id/me` | Моё участие: `Entry.status`, `eliminatedInRound`, мои прогнозы. Нет участия — 404 |

`currentRound` — раунд с минимальным `index` в статусе `PENDING` или `LOCKED`; `null`, если таких нет.

## 3. Predictions

| Метод | Путь | Тело | Описание |
|---|---|---|---|
| PUT | `/api/rounds/:roundId/predictions` | `{ "predictions": [{ "matchId": "...", "pick": "HOME" \| "DRAW" \| "AWAY", "skillScore": "2-0"? }] }` | Сохранить/изменить прогнозы на матчи раунда до `lockAt` |

Правила (проверяются в этом порядке, запрос атомарен — либо сохраняются все элементы, либо ни один):
1. 401 без сессии; 403 `USER_BANNED`; 403 `NOT_PARTICIPANT`; 422 `ENTRY_ELIMINATED`.
2. `Clock.now() >= lockAt` — 422 `ROUND_LOCKED`, в БД ничего не меняется (решается по `Clock`, а не по тому, успел ли воркер перевести раунд в `LOCKED`).
3. `matchId` вне раунда — 422 `MATCH_NOT_IN_ROUND`; матч `CANCELLED`/`FINISHED` — 422 `MATCH_NOT_PREDICTABLE`; `pick = DRAW` на матч `BASKETBALL` — 422 `PICK_NOT_ALLOWED`.
4. `skillScore` опционален, формат `H-A` — два целых 0–999 через дефис (`^\d{1,3}-\d{1,3}$`); для `BASKETBALL` счёт не может быть равным. Иначе 400 `VALIDATION_ERROR`. Влияет только на тайбрейк (SPEC §2.4).
- Можно отправить прогнозы на часть матчей раунда; каждая пара `(entryId, matchId)` — upsert.
- Повторная отправка того же прогноза идемпотентна (одна запись `Prediction` на `(entryId, matchId)`), параллельные запросы не дают 500.
- Изменение прогноза до `lockAt` — разрешено (предложение, ⏳ Owner, подтвердить в SPEC).
- Квалификация: когда у пользователя впервые становится **≥ 2 записей `Prediction`** (за всё время, по всем турнирам), в той же транзакции ставится `User.qualifiedAt` и `qualifiedCount + 1` у его трекинг-ссылки, ровно один раз. Изменение существующего прогноза записью не считается.

## 4. Leaderboard

| Метод | Путь | Описание |
|---|---|---|
| GET | `/api/tournaments/:id/leaderboard` | Позиции: игрок (публичное имя — ⏳ Owner SPEC §9 п.10: `displayName` или маскированный email; сам email не отдаётся), угаданные прогнозы, пройденные раунды, точные `skillScore`, `status` (ALIVE / ELIMINATED / WINNER); `aliveCount` / `totalCount`. Порядок: пройденные раунды ↓, угаданные прогнозы ↓, тайбрейк — точные `skillScore` ↓ (SPEC §2.5). Глобальный лидерборд — ⏳ Owner (SPEC §9 п.10) |

## 5. Tracking Links (публичная часть)

| Метод | Путь | Описание |
|---|---|---|
| GET | `/r/:code` | Не API: ставит cookie посетителя (случайный id) и трекинг-кода; `clicks + 1` только для нового посетителя этой ссылки (`TrackingClick` по `(trackingLinkId, visitorHash)`), редирект на лендинг/регистрацию. Неизвестный код — редирект без учёта и без cookie кода |

## 6. Admin CRUD

Все пути под `/api/admin/*`, только `role = ADMIN` (401 без сессии, 403 `FORBIDDEN` для не-админа).

**Аудит (SPEC §4).** Каждый мутирующий админ-эндпоинт ниже в той же транзакции пишет **ровно одну** запись `AdminAuditLog` (`actorId`, `action`, `entityType`, `entityId`, `meta`, `createdAt = Clock.now()`). Действие без записи журнала — дефект.
- Соответствие эндпоинт → `action` указано в колонке «Аудит» таблиц ниже.
- **Исключение:** `POST /api/admin/uploads/logo` журнал не пишет — загрузка файла не меняет данные игры; URL логотипа попадает в журнал при `MATCH_CREATE` / `MATCH_UPDATE`.
- Идемпотентный повтор, который ничего не меняет (повторный `cancel` уже отменённого матча, повторный `ban`), запись **не** добавляет.
- `meta` — Zod-схема на каждый `action` в `packages/shared`; ключи `email`, `walletAddress`, `lastIp`, `deviceHash` в `meta` запрещены (Zod отклоняет).
- Действия симулятора, меняющие результат матча (§7), пишут журнал так же, с `actorId` вызывающего админа и `meta.via = "simulator"`.

### Dashboard
| Метод | Путь | Ответ |
|---|---|---|
| GET | `/api/admin/dashboard` | `{ totalUsers, activeTournaments, todaysFixtures, pendingResults }` |

Определения (всё по `Clock.now()`, сутки — UTC): `totalUsers` — все `User`; `activeTournaments` — турниры в `OPEN` или `RUNNING`; `todaysFixtures` — матчи со `startsAt` в текущих UTC-сутках, кроме `CANCELLED`; `pendingResults` — матчи со `startsAt < now` в статусе `SCHEDULED` или `LIVE`.

### Tournaments & Rounds
| Метод | Путь | Описание | Аудит |
|---|---|---|---|
| GET / POST | `/api/admin/tournaments` | Список / создать (`name`, `sport`: `FOOTBALL` \| `BASKETBALL`, `prizePool`, `startAt`, `endAt`; `slug` генерируется из `name`, при коллизии — суффикс) | POST: `TOURNAMENT_CREATE` |
| GET / PATCH / DELETE | `/api/admin/tournaments/:id` | Чтение / изменение / удаление (удаление только в DRAFT, иначе 409 `INVALID_STATUS_TRANSITION`). `sport` меняется только в `DRAFT` | `TOURNAMENT_UPDATE` / `TOURNAMENT_DELETE` |
| POST | `/api/admin/tournaments/:id/status` | `{ "status": "OPEN" \| "RUNNING" \| "FINISHED" }`. Разрешены только переходы на шаг вперёд: `DRAFT→OPEN→RUNNING→FINISHED`; иное — 409 `INVALID_STATUS_TRANSITION`. Автоматические переходы и условие `FINISHED` — ⏳ Owner (SPEC §9 п.1) | `TOURNAMENT_STATUS` |
| GET / POST | `/api/admin/tournaments/:id/rounds` | Раунды / создать слот (`index`, `lockAt`) | POST: `ROUND_CREATE` |
| PATCH | `/api/admin/rounds/:roundId` | Изменить `lockAt` — только в статусе `PENDING` (иначе 409 `ROUND_NOT_EDITABLE`) и не позже самого раннего `startsAt` матчей раунда (иначе 422 `LOCK_AFTER_KICKOFF`). Перенести раунд (`{ "postpone": true, ... }`) — семантика переноса ⏳ Owner (SPEC §9 п.3) | `ROUND_UPDATE` / `ROUND_POSTPONE` |
| PUT | `/api/admin/rounds/:roundId/matches` | `{ "matchIds": [...] }` — состав матчей раунда, **1–5 матчей** (иначе 400 `VALIDATION_ERROR`); только в `PENDING` (иначе 409 `ROUND_NOT_EDITABLE`). 422 `LOCK_AFTER_KICKOFF`, если у матча `startsAt < lockAt`; 422 `SPORT_MISMATCH`, если `Match.sport` ≠ `Tournament.sport`; 422 `MATCH_NOT_PREDICTABLE` для `CANCELLED`/`FINISHED` матча | `ROUND_MATCHES_SET` |

### Matches + Manual Form
| Метод | Путь | Описание | Аудит |
|---|---|---|---|
| GET | `/api/admin/matches` | Мастер-таблица (фильтры: дата, спорт, лига, source, status, `roundId` / `unassigned=true`) | — |
| POST | `/api/admin/matches` | **Ручное создание** (fallback к провайдеру): `sport` (`FOOTBALL` \| `BASKETBALL`), `league`, `home`, `away`, `startsAt`, `homeLogoUrl?`, `awayLogoUrl?`; `source = MANUAL`, `roundId = null` до включения в раунд | `MATCH_CREATE` |
| POST | `/api/admin/uploads/logo` | Загрузка логотипа (multipart): только `image/png`, `image/jpeg`, `image/webp`, до 1 МБ (SVG запрещён — XSS); иначе 400. Ответ `{ "url": "..." }` | нет (исключение, см. выше) |
| POST | `/api/admin/matches/import` | Импорт из `SportsProvider` (API-Sports; на staging/preview — fake-провайдер, §7) `{ "sport", "league"?, "from", "to" }`; повторный импорт не создаёт дублей (`provider + externalId`, `provider` = `api-sports:football` / `api-sports:basketball`) | `MATCH_IMPORT` (одна запись на вызов, `meta.matchIds`) |
| PATCH | `/api/admin/matches/:id` | Правка полей матча (`sport`, `league`, `home`, `away`, `startsAt`, логотипы); результат и статус — только через `cancel` / `override` | `MATCH_UPDATE` |
| POST | `/api/admin/matches/:id/cancel` | `status = CANCELLED`; пишет `overriddenBy` и `overriddenAt`; никто не выбывает из-за матча; раунд помечается `needsAdminDecision`, если отменены **все** его матчи. Повторный вызов идемпотентен (200, без новой записи журнала) | `MATCH_CANCEL` |
| POST | `/api/admin/matches/:id/override` | `{ "status"?: "SCHEDULED" \| "LIVE" \| "FINISHED", "winner"?: "HOME" \| "DRAW" \| "AWAY", "homeScore"?: int, "awayScore"?: int }` — ручной результат или повторная активация; `status = FINISHED` требует `winner`, `winner` без `FINISHED` — 400; `winner = DRAW` для `BASKETBALL` — 400; счёт, если передан, должен соответствовать `winner` (иначе 400); пишет `overriddenBy` и `overriddenAt`; пересчёт затронутого раунда выполняется один раз. Последствия override уже `SETTLED`-раунда — ⏳ Owner (SPEC §9 п.4) | `MATCH_OVERRIDE` |

### Users
| Метод | Путь | Описание | Аудит |
|---|---|---|---|
| GET | `/api/admin/users` | Email, кошелёк, `lastIp`, `deviceHash`, `isBanned`, `multiAccountFlag` (совпадение `lastIp` или `deviceHash` с другим аккаунтом, пустые значения не совпадают) | — |
| POST | `/api/admin/users/:id/ban` | `isBanned = true`, действует мгновенно (следующий же запрос игрока). Повтор для уже забаненного — 200 без записи. Влияние на `Entry` / победу — ⏳ Owner (SPEC §9 п.7) | `USER_BAN` |
| POST | `/api/admin/users/:id/unban` | `isBanned = false` (повтор — 200 без записи) | `USER_UNBAN` |

### Payouts Queue
| Метод | Путь | Описание | Аудит |
|---|---|---|---|
| GET | `/api/admin/payouts` | Очередь: email, `walletAddress`, `amount`, `status`, `paidAt` | — |
| POST | `/api/admin/payouts/:id/mark-paid` | PENDING → PAID, `paidAt = Clock.now()`. Повторно — 409 `ALREADY_PAID`. Забаненный победитель — 409 `PAYOUT_USER_BANNED` | `PAYOUT_MARK_PAID` |

Создание выплаты: при определении победителя система создаёт `Payout` (PENDING, снимок `walletAddress`), когда у победителя есть кошелёк; если кошелька нет — создаётся при первом `PATCH /api/me` с кошельком. Забаненному выплата не создаётся. Выплата только ручная (SPEC §7 п.5). Сумма и валюта — ⏳ Owner (SPEC §9 п.2).

### Audit Log
| Метод | Путь | Описание |
|---|---|---|
| GET | `/api/admin/audit` | Журнал админ-действий, новые сверху; фильтры `entityType`, `entityId`, `actorId`, `action`. Элемент: `id, actor: { id, email }, action, entityType, entityId, meta, createdAt`. Только чтение |

### Tracking Links
| Метод | Путь | Описание | Аудит |
|---|---|---|---|
| GET / POST | `/api/admin/tracking-links` | Список (campaign, URL, clicks, registrations, qualifiedCount) / создать (`campaign`, `code?` — иначе генерируется; занятый код — 409 `DUPLICATE_CODE`) | POST: `TRACKING_LINK_CREATE` |
| PATCH / DELETE | `/api/admin/tracking-links/:id` | Изменить campaign / удалить (удаление — только без регистраций, иначе 409 `TRACKING_LINK_IN_USE`) | `TRACKING_LINK_UPDATE` / `TRACKING_LINK_DELETE` |

## 7. Staging Simulator (только для QA)
Доступен **только** при `APP_ENV=staging` или `APP_ENV=preview` и только админу (не-админ — 403 `FORBIDDEN`); при любом другом `APP_ENV` (в т.ч. отсутствующем) все пути отвечают 404 — роуты не регистрируются/не отвечают ещё до проверки сессии.

| Метод | Путь | Описание |
|---|---|---|
| POST | `/api/staging/simulator/clock` | `{ "now": "ISO" }` или `{ "shiftSeconds": 3600 }` — сдвинуть/задать время `Clock`; сразу ставит в очередь задачу «tick» воркера (закрытие раундов с `lockAt <= now`, расчёт готовых раундов), т.к. отложенные задачи BullMQ живут по реальному времени |
| POST | `/api/staging/simulator/clock/reset` | Вернуть реальное время |
| POST | `/api/staging/simulator/matches/:id/result` | `{ "status": "FINISHED" \| "CANCELLED", "winner"?: "HOME" \| "DRAW" \| "AWAY", "homeScore"?: int, "awayScore"?: int }` — принудительный исход; проходит через ту же доменную логику и валидацию, что `cancel` / `override` (в т.ч. `overriddenBy` = вызывающий админ и запись `AdminAuditLog` `MATCH_CANCEL` / `MATCH_OVERRIDE` с `meta.via = "simulator"`) |
| POST | `/api/staging/simulator/rounds/:roundId/settle` | Запустить расчёт раунда (проверка идемпотентности повторным вызовом) |
| PUT | `/api/staging/simulator/provider/fixtures/:externalId` | Задать, что вернёт fake-`SportsProvider` для матча: `{ "sport", "league", "home", "away", "startsAt", "status", "winner"?, "homeScore"?, "awayScore"? }`. Состояние fake-провайдера хранится вне схемы БД (Redis) |
| POST | `/api/staging/simulator/provider/sync` | Синхронно выполнить одну итерацию воркера синка против fake-провайдера. Ответ `{ "created": n, "updated": n, "skippedOverridden": n }` |
| POST | `/api/staging/simulator/seed` | Пересоздать фиксированный набор тестовых данных (см. ниже). Ответ: `{ "now": "ISO", "ids": { ... } }` |
| POST | `/api/staging/simulator/login-as` | `{ "userId": "..." }` — выдать вызывающему сессию указанного **не-админа** из seed (для E2E). Для админа-цели — 403 |

**fake-`SportsProvider`.** При `APP_ENV=staging|preview` воркер синка и `POST /api/admin/matches/import` используют реализацию `FakeSportsProvider` (`provider = "fake"`); реальный API-Sports на preview не вызывается. В любом другом `APP_ENV` fake-провайдер не регистрируется. Это реализация интерфейса `SportsProvider`, а не отдельная логика синка — проверяется тот же код.

**Набор `seed` (фиксированный, детерминированный).** Удаляет все игровые данные и всех пользователей с `role = PLAYER`; пользователи `ADMIN` (в т.ч. вызывающий) сохраняются. Ставит `Clock` на `now = 2027-03-10T12:00:00Z` (или на `{ "now" }` из тела; все даты ниже — относительно `now`). Создаёт:

| Ключ в `ids` | Данные |
|---|---|
| `users.p1`, `users.p2` | PLAYER, email есть, `ALIVE` в `tRunning`; `p1` пришёл по `links.seed` |
| `users.p3`, `users.p4` | PLAYER, одинаковый `deviceHash = "seed-device-shared"` (мультиакк-флаг, E2E-09) |
| `users.p5`, `users.p6` | PLAYER, одинаковый `lastIp = "203.0.113.7"` |
| `users.p7` | PLAYER, `walletAddress` задан, `Entry = WINNER` в `tFinished`, `Payout` `PENDING` (`payouts.p7`; `amount = prizePool` турнира как временное значение до SPEC §9 п.1–2) |
| `users.p8` | PLAYER **без email** (как вход через Telegram) |
| `tournaments.tDraft` | `DRAFT`, FOOTBALL |
| `tournaments.tOpen` | `OPEN`, FOOTBALL; раунд `rounds.tOpenR1` (`PENDING`, `lockAt = now+1d`) с матчем `startsAt = now+1d+6h` |
| `tournaments.tOpenBasket` | `OPEN`, BASKETBALL; раунд `rounds.tBasketR1` (`PENDING`, `lockAt = now+4h`) с матчем `matches.basket1` (`startsAt = now+5h`, SCHEDULED) |
| `tournaments.tRunning` | `RUNNING`, FOOTBALL; `rounds.tRunR1` `SETTLED` (2 матча `FINISHED`, `startsAt = now−18h`, `p1` и `p2` угадали); `rounds.tRunR2` `PENDING`, `lockAt = now+2h`, матчи `matches.r2m1`, `matches.r2m2` (`startsAt = now+3h`, SCHEDULED) |
| `tournaments.tFinished` | `FINISHED`, FOOTBALL; 1 раунд `SETTLED`, матч `startsAt = now−5d` |
| `matches.pendingToday` | без раунда, `startsAt = now−1h`, `SCHEDULED` |
| `matches.liveToday` | без раунда, `startsAt = now−30m`, `LIVE` |
| `matches.pendingYesterday` | без раунда, `startsAt = now−20h`, `SCHEDULED` |
| `matches.cancelledToday` | без раунда, `startsAt = now+6h`, `CANCELLED` |
| `matches.fake1` | без раунда, `source = API`, `provider = "fake"`, `externalId = "fake-1"`, `startsAt = now+1d`; та же запись заведена в fake-провайдере |
| `links.seed` | `TrackingLink` `code = "SEED1"`, `campaign = "Seed"` |

Ожидаемые KPI сразу после `seed` (BE-20): `totalUsers` = число ADMIN + 8; `activeTournaments` = 3; `todaysFixtures` = 5 (`r2m1`, `r2m2`, `basket1`, `pendingToday`, `liveToday`); `pendingResults` = 3 (`pendingToday`, `liveToday`, `pendingYesterday`).

## 8. Фоновые задачи (worker, не HTTP)
- Синк матчей из `SportsProvider` (API-Sports: API-Football и API-Basketball; fake на staging/preview). Не перезаписывает статус/результат матча, у которого `overriddenAt` не `null` (ручное решение админа приоритетно). Маппинг статусов провайдера вроде postponed/abandoned — ⏳ Owner (SPEC §9).
- Закрытие приёма прогнозов в `lockAt` (раунд → LOCKED), время — по `Clock`.
- Расчёт раунда после завершения всех его матчей (раунд → SETTLED, выбывание); раунд с `needsAdminDecision = true` не рассчитывается и никого не выбивает. Все задачи идемпотентны.
- Правило расчёта (SPEC §2.2): по каждому `ALIVE`-участию берутся все не `CANCELLED` матчи раунда; нет прогноза хотя бы на один — `ELIMINATED` (пропуск = выбытие); хотя бы один `pick ≠ winner` — `ELIMINATED`; иначе остаётся `ALIVE`. `eliminatedInRound = Round.index`. `skillScore` на выбывание не влияет. Покрывается unit-тестами Vitest (AGENTS §8).
