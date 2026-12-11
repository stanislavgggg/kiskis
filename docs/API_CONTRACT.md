# docs/API_CONTRACT.md — базовый контракт API

Статус: **Gate 0: технические правки GGG-4 + решения Owner из GGG-1 (SPEC §7) + решения CTO по SPEC §9 и выбор Auth.js v5 (GGG-8) + закрытие пробелов Admin API (GGG-28) + заголовок `X-Server-Now` (GGG-30).** Владелец: Architect / Spec-Keeper — единственный, кто меняет контракт (через PR на спеку).
Backend реализует, Frontend интегрируется строго по контракту (не придумывает эндпоинты), QA пишет проверки по нему.
Открытых пометок «ждёт Owner» нет: вопросы SPEC §9 закрыты решениями CTO (автопилот, GGG-7).

## Общие правила
- Next.js Route Handlers под префиксом `/api`. JSON, UTF-8. Даты — ISO 8601 в UTC.
- Все тела запросов и query-параметры валидируются Zod. Общие типы запросов/ответов — в `packages/shared`.
- Аутентификация — сессия Auth.js v5 (httpOnly cookie, JWT-стратегия, см. §1). Админ-эндпоинты требуют `role = ADMIN`.
- `role` и `isBanned` проверяются **по БД на каждом запросе**, а не из содержимого сессии/JWT — бан и снятие роли действуют мгновенно.
- Время сервера берётся только через `Clock` (для симулятора). Любое сравнение с `lockAt` — `Clock.now()`, не системное время и не только `Round.status`.
- **Серверное время в ответе — заголовок `X-Server-Now`** (GGG-30). Каждый ответ эндпоинтов `/api/*`, обёрнутых общим хендлером (`api()` в `apps/web/server/http.ts`), — успешный **и** с ошибкой контракта (4xx/5xx) — содержит `X-Server-Now: <ISO 8601 UTC с миллисекундами>` = `Clock.now()` на момент формирования ответа (`toISOString()`, напр. `2027-03-10T12:00:00.000Z`). На staging/preview это время симулятора (`OffsetClock`), в production — системное. Имя и формат — константы и Zod-схема в `packages/shared`: `SERVER_NOW_HEADER = "x-server-now"`, `serverNowHeaderSchema = isoDate` (`z.string().datetime()`). Тела ответов не меняются. Исключения (заголовка может не быть): `/api/auth/*` (хендлеры Auth.js), ответ, где сбой произошёл до получения `Clock` (500 из `getDeps`). Фронт считает «сейчас» только как `clientNow + (X-Server-Now − clientNow в момент ответа)` по последнему успешно разобранному значению (таймер до `lockAt`, Countdown); заголовок HTTP `Date` и `Date.now()` без поправки для игровых дедлайнов не используются. Заголовок нет — смещение не меняется (остаётся прежнее, изначально 0). Таймер — только отображение: принимает ли сервер прогноз, решает правило §3 п.2.
- Списки (`GET` админки, матчи, пользователи, лидерборд) — пагинация `?limit=` (по умолчанию 50, максимум 200) и `?cursor=`; ответ `{ "items": [...], "nextCursor": "..." | null }`.
- Ответы публичных и игровых эндпоинтов **никогда** не содержат `email`, `walletAddress`, `lastIp`, `deviceHash`, `name`, `image` других пользователей. Публичное имя игрока (`publicName`) = `displayName`, если задано, иначе `Player-<первые 6 символов User.id>`.
- Актив выплаты (`asset`) берётся из типизированного конфига `packages/shared` (Zod, сейчас `"USDT"`), в БД не хранится; во всех ответах с `amount` рядом отдаётся `asset`.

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
| 409 | Конфликт состояния (повторная отметка PAID, выплата забаненному, дубль кода трекинг-ссылки, недопустимый переход статуса, уже участвует, правка раунда не в `PENDING`, пересчёт не последнего / завершённого раунда, дубль `index` раунда, матч уже в другом раунде) |
| 422 | Прогноз после `lockAt`, игрок выбыл, матч не в этом раунде / отменён, исход недопустим для вида спорта, нарушен инвариант `lockAt` (в т.ч. перенос в прошлое) или вида спорта |
| 500 | Непредвиденная ошибка сервера (`INTERNAL_ERROR`); доменные ошибки 500 не дают |
| 502 | Сбой внешнего `SportsProvider` при импорте матчей (`PROVIDER_ERROR`) |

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
| `ACTIVE_TOURNAMENT_EXISTS` | 409 | Уже есть другой активный турнир: `Entry` `ALIVE` в турнире `OPEN`/`RUNNING` (SPEC §9 п.6) |
| `TOURNAMENT_NOT_OPEN` | 409 | Вступление в турнир в статусе `RUNNING` / `FINISHED` (`DRAFT` — 404 `NOT_FOUND`) |
| `INVALID_STATUS_TRANSITION` | 409 | Переход статуса турнира/раунда/выплаты вне разрешённого графа; ручной `FINISHED` при раунде, ждущем расчёта; правка `prizePool` в `FINISHED` |
| `ALREADY_PAID` | 409 | Повторная отметка `PAID` |
| `PAYOUT_USER_BANNED` | 409 | Отметка `PAID` выплаты забаненного пользователя (защитная проверка: при бане `PENDING`-выплата удаляется, SPEC §9 п.7) |
| `DUPLICATE_CODE` | 409 | Код трекинг-ссылки уже занят |
| `TRACKING_LINK_IN_USE` | 409 | Удаление ссылки с регистрациями |
| `DISPLAY_NAME_TAKEN` | 409 | `PATCH /api/me`: ник уже занят другим пользователем (сравнение без учёта регистра) |
| `ROUND_NOT_EDITABLE` | 409 | Админ меняет `lockAt` или состав матчей раунда в статусе `LOCKED` / `SETTLED`; перенос `SETTLED`-раунда; любая правка раунда турнира в `FINISHED` |
| `ROUND_INDEX_TAKEN` | 409 | `POST /api/admin/tournaments/:id/rounds`: раунд с таким `index` в турнире уже есть (в т.ч. при гонке — по ошибке уникальности `(tournamentId, index)`, не 500) |
| `MATCH_IN_OTHER_ROUND` | 409 | `PUT /api/admin/rounds/:roundId/matches`: матч уже входит в **другой** раунд (`Match.roundId` не `null` и ≠ `roundId`); сначала его надо исключить из того раунда |
| `ROUND_RESETTLE_FORBIDDEN` | 409 | `override` / `cancel` матча `SETTLED`-раунда, который не последний рассчитанный в турнире, или турнир `FINISHED`; в `SETTLED`-раунде override со `status ≠ FINISHED` или `cancel` последнего не отменённого матча (SPEC §9 п.4) |
| `ROUND_LOCKED` | 422 | Прогноз при `Clock.now() >= lockAt` (только игровой эндпоинт прогнозов) |
| `ENTRY_ELIMINATED` | 422 | Прогноз по участию не в статусе `ALIVE` (выбыл, в т.ч. по бану, или уже `WINNER`) |
| `MATCH_NOT_IN_ROUND` | 422 | `matchId` не принадлежит раунду |
| `MATCH_NOT_PREDICTABLE` | 422 | Прогноз на матч в статусе `CANCELLED` / `FINISHED` |
| `LOCK_AFTER_KICKOFF` | 422 | `lockAt` позже `startsAt` самого раннего (не отменённого) матча раунда |
| `LOCK_IN_PAST` | 422 | Перенос раунда с новым `lockAt <= Clock.now()` |
| `PICK_NOT_ALLOWED` | 422 | `pick = DRAW` на матч `BASKETBALL` (SPEC §2.3) |
| `SPORT_MISMATCH` | 422 | Матч другого вида спорта добавляется в раунд турнира |
| `INTERNAL_ERROR` | 500 | Непредвиденная ошибка (логируется сервером); текст без деталей |
| `PROVIDER_ERROR` | 502 | `POST /api/admin/matches/import`: `SportsProvider` не ответил, ответил не-2xx или вернул ошибки в теле. Текст без деталей провайдера (детали — в лог сервера). Данные не меняются: фикстуры запрашиваются до любой записи в БД |

## 1. Auth
Библиотека — **Auth.js v5** (`next-auth@5`) + `@auth/prisma-adapter` (SPEC §9, «Auth»). Таблицы адаптера — `Account`, `Session`, `VerificationToken` и поля `User.emailVerified`, `name`, `image` в `prisma/schema.prisma`. `User.email` nullable: Telegram Login email не передаёт.

**Провайдеры:**
| Провайдер (`Account.provider`) | Тип | Правила |
|---|---|---|
| `nodemailer` | email, magic link | Ссылка входа на email; `VerificationToken` одноразовый, срок жизни 24 ч (дефолт Auth.js). Новый email → новый `User` |
| `google` | OAuth | Профиль Google: `email`, `name`, `image`. Автосвязывание с существующим `User` по email **выключено** (дефолт Auth.js; ошибка `OAuthAccountNotLinked` показывается переведённым текстом) |
| `telegram` | Credentials | Данные виджета Telegram Login (`id, first_name?, last_name?, username?, photo_url?, auth_date, hash`) проверяются на сервере: `hash` = HMAC-SHA256 строки проверки (поля кроме `hash`, отсортированы, `key=value` через `\n`) с ключом `SHA256(bot_token)`, сравнение в константное время; `Clock.now() − auth_date ≤ 86400 c`. Неверная подпись или устаревшие данные — вход отклонён. Успех: найти/создать `Account { type: "credentials", provider: "telegram", providerAccountId: String(id) }` и его `User` (без email). Имя/фото Telegram не сохраняются |

- **Сессия — JWT** (`session.strategy = "jwt"`, обязательна для Credentials-провайдера). В токене — только `userId`; `role` и `isBanned` читаются из БД на каждом запросе (см. «Общие правила»). Таблица `Session` в MVP не наполняется.
- Вход забаненного пользователя не блокируется (он видит профиль и статус выплаты), блокируются действия — по правилам эндпоинтов (`USER_BANNED`).
- Секреты — только переменные окружения (AGENTS.md §11): `AUTH_SECRET`, `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET`, `AUTH_TELEGRAM_BOT_TOKEN`, `EMAIL_SERVER`, `EMAIL_FROM`; в репо — только `.env.example` без значений.
- Конфиг провайдеров (включён/выключен, срок magic link) — типизированный, Zod, в `packages/shared` / env; не в БД.

| Метод | Путь | Описание |
|---|---|---|
| * | `/api/auth/*` | Хендлеры Auth.js v5 (`signin`, `callback/:provider`, `signout`, `session`, `csrf`) |
| GET | `/api/me` | Текущий пользователь: `id, email, displayName, publicName, role, walletAddress, isBanned, qualifiedAt`, `trackingLink: { code } \| null`, его участия (`tournamentId, status, eliminatedInRound, eliminationReason`), его выплаты (`tournamentId, amount, asset, status, paidAt`) — для экрана Profile / Wallet |
| PATCH | `/api/me` | Обновить `walletAddress` и/или `displayName` (оба опциональны, минимум одно поле). `walletAddress` — формат валидирует Zod. `displayName` — ник `^[A-Za-z0-9_]{3,24}$`, `null` — сбросить; иначе 400 `VALIDATION_ERROR`. Ник уникален без учёта регистра (`displayNameKey = lower(displayName)`, `@unique`): занят другим — 409 `DISPLAY_NAME_TAKEN` (в т.ч. при гонке — по ошибке уникальности, не 500); свой же ник в другом регистре — 200. Уже созданный `Payout` хранит снимок кошелька и этим запросом не меняется. Первая установка кошелька у `WINNER` без выплаты создаёт `Payout` (§6, Payouts Queue) |

При регистрации (создание `User` любым провайдером — `events.createUser` адаптера или создание в `authorize` Telegram): если есть cookie трекинг-кода (см. §5), ставится `User.trackingLinkId` и `registrations + 1` у ссылки (ровно один раз на пользователя).

## 2. Tournaments / Rounds (игрок)

| Метод | Путь | Описание |
|---|---|---|
| GET | `/api/tournaments` | Список турниров со статусами OPEN / RUNNING / FINISHED (`DRAFT` не отдаётся). В элементе: `id, slug, name, sport, prizePool, status, startAt, endAt, aliveCount, totalCount, currentRound: { id, index, lockAt, status } \| null` |
| GET | `/api/tournaments/:id` | Турнир + раунды + матчи (`sport`, лига, команды, логотипы, `startsAt`, статус, `winner`), `aliveCount`, `currentRound`. `DRAFT` — 404. Чужие прогнозы не отдаются |
| POST | `/api/tournaments/:id/join` | Вступить: создаёт `Entry` (ALIVE). Только при статусе `OPEN`: `DRAFT` — 404 `NOT_FOUND` (игрок его не видит), `RUNNING` / `FINISHED` — 409 `TOURNAMENT_NOT_OPEN`. 409 `ALREADY_JOINED` / `ACTIVE_TOURNAMENT_EXISTS`; 403 `USER_BANNED` |
| GET | `/api/tournaments/:id/me` | Моё участие: `Entry.status`, `eliminatedInRound`, мои прогнозы. Нет участия — 404 |

`currentRound` — раунд с минимальным `index` в статусе `PENDING` или `LOCKED`; `null`, если таких нет. В элементе раунда также `postponedAt` (раунд перенесён — показать игроку новый `lockAt`).
`POST .../join`: «активный турнир» — `Entry` `ALIVE` в другом турнире `OPEN`/`RUNNING` (SPEC §9 п.6); участие `ELIMINATED` или `WINNER` не мешает вступить. Турнир переходит `OPEN → RUNNING` автоматически при закрытии приёма его первого раунда (§8), после этого `join` — 409 `TOURNAMENT_NOT_OPEN`.
`GET /api/tournaments/:id/me`: в участии также `eliminationReason` (`ROUND` \| `BAN` \| `null`).

## 3. Predictions

| Метод | Путь | Тело | Описание |
|---|---|---|---|
| PUT | `/api/rounds/:roundId/predictions` | `{ "predictions": [{ "matchId": "...", "pick": "HOME" \| "DRAW" \| "AWAY", "skillScore": "2-0"? }] }` | Сохранить/изменить прогнозы на матчи раунда до `lockAt` |

Правила (проверяются в этом порядке, запрос атомарен — либо сохраняются все элементы, либо ни один):
1. 401 без сессии; 403 `USER_BANNED`; 403 `NOT_PARTICIPANT`; 422 `ENTRY_ELIMINATED` (участие не `ALIVE`).
2. `Clock.now() >= lockAt` — 422 `ROUND_LOCKED`, в БД ничего не меняется (решается по `Clock`, а не по тому, успел ли воркер перевести раунд в `LOCKED`).
3. `matchId` вне раунда — 422 `MATCH_NOT_IN_ROUND`; матч `CANCELLED`/`FINISHED` — 422 `MATCH_NOT_PREDICTABLE`; `pick = DRAW` на матч `BASKETBALL` — 422 `PICK_NOT_ALLOWED`.
4. `skillScore` опционален, формат `H-A` — два целых 0–999 через дефис (`^\d{1,3}-\d{1,3}$`); для `BASKETBALL` счёт не может быть равным. Иначе 400 `VALIDATION_ERROR`. Влияет только на тайбрейк (SPEC §2.4).
- Можно отправить прогнозы на часть матчей раунда; каждая пара `(entryId, matchId)` — upsert.
- Повторная отправка того же прогноза идемпотентна (одна запись `Prediction` на `(entryId, matchId)`), параллельные запросы не дают 500.
- Изменение прогноза до `lockAt` — разрешено (SPEC §9 п.5): upsert меняет `pick` и `skillScore`, `updatedAt` обновляется, новая запись не создаётся. После переноса раунда (`postpone`) приём снова открыт до нового `lockAt`.
- Квалификация: когда у пользователя впервые становится **≥ 2 записей `Prediction`** (за всё время, по всем турнирам), в той же транзакции ставится `User.qualifiedAt` и `qualifiedCount + 1` у его трекинг-ссылки, ровно один раз. Изменение существующего прогноза записью не считается.

## 4. Leaderboard

| Метод | Путь | Описание |
|---|---|---|
| GET | `/api/tournaments/:id/leaderboard` | Позиции: `userId`, `publicName` (`displayName` или `Player-<первые 6 символов id>`; email не отдаётся и не маскируется), угаданные прогнозы, пройденные раунды, точные `skillScore`, `status` (ALIVE / ELIMINATED / WINNER); `aliveCount` / `totalCount`. Порядок: пройденные раунды ↓, угаданные прогнозы ↓, тайбрейк — точные `skillScore` ↓ (SPEC §2.5). Учитываются только прогнозы на матчи, входящие в раунды турнира. `DRAFT` — 404 |

Лидерборд **только по турниру**; глобального лидерборда в MVP нет (SPEC §9 п.10).

## 5. Tracking Links (публичная часть)

| Метод | Путь | Описание |
|---|---|---|
| GET | `/r/:code` | Не API: ставит cookie посетителя (случайный id) и трекинг-кода; `clicks + 1` только для нового посетителя этой ссылки (`TrackingClick` по `(trackingLinkId, visitorHash)`), редирект на лендинг/регистрацию. Неизвестный код — редирект без учёта и без cookie кода |

## 6. Admin CRUD

Все пути под `/api/admin/*`, только `role = ADMIN` (401 без сессии, 403 `FORBIDDEN` для не-админа).

**Аудит (SPEC §4).** Каждый мутирующий админ-эндпоинт ниже в той же транзакции пишет **ровно одну** запись `AdminAuditLog` (`actorId`, `action`, `entityType`, `entityId`, `meta`, `createdAt = Clock.now()`). Действие без записи журнала — дефект.
- Соответствие эндпоинт → `action` указано в колонке «Аудит» таблиц ниже.
- **Исключение:** `POST /api/admin/uploads/logo` журнал не пишет — загрузка файла не меняет данные игры; URL логотипа попадает в журнал при `MATCH_CREATE` / `MATCH_UPDATE`.
- **Исключение (GGG-28): `POST /api/admin/matches/import`** — запись `MATCH_IMPORT` пишется **отдельной транзакцией после** применения фикстур, а не в той же. Причина: импорт использует тот же код, что воркер синка (§8), где каждая фикстура применяется своей идемпотентной транзакцией (`provider + externalId`); одна транзакция на весь импорт держала бы блокировки на время всего пакета и расходилась бы с кодом синка. Правила:
  - запись одна на вызов, только если импорт что-то создал или изменил (`created + updated > 0`); `entityType = Match`, `entityId` — первый из `meta.matchIds`, `meta: { matchIds, created, updated }`;
  - повтор импорта без изменений записи не даёт (как идемпотентный повтор выше);
  - сбой провайдера (502 `PROVIDER_ERROR`) — ничего не изменено, записи нет;
  - допустимый в MVP пробел: сбой БД посреди пакета оставляет уже применённые фикстуры без записи `MATCH_IMPORT`. Это безопасно для игры: импорт не меняет состав раундов, не трогает матчи с `overriddenAt` и матчи `SETTLED`-раундов (те же правила, что у синка, который журнал админа не пишет). Сервер логирует такой сбой; админ повторяет импорт.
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
| GET / PATCH / DELETE | `/api/admin/tournaments/:id` | Чтение / изменение / удаление (удаление только в DRAFT, иначе 409 `INVALID_STATUS_TRANSITION`). `sport` меняется только в `DRAFT`; `prizePool` не меняется в `FINISHED` (409 `INVALID_STATUS_TRANSITION`) | `TOURNAMENT_UPDATE` / `TOURNAMENT_DELETE` |
| POST | `/api/admin/tournaments/:id/status` | `{ "status": "OPEN" \| "RUNNING" \| "FINISHED" }`. Разрешены только переходы на шаг вперёд: `DRAFT→OPEN→RUNNING→FINISHED`; иное — 409 `INVALID_STATUS_TRANSITION`. Ручной `RUNNING→FINISHED`: 409 `INVALID_STATUS_TRANSITION`, если есть раунд `LOCKED` с `needsAdminDecision = false`; иначе в той же транзакции кандидаты = все `ALIVE`, к ним применяется тайбрейк (§8 «Проверка победителя»), назначаются `WINNER`, фиксируется `prizePerWinner`, создаются выплаты (правило «Создание выплаты» ниже); `meta.winnerEntryIds`. Автоматические переходы (`OPEN→RUNNING` при закрытии приёма, `RUNNING→FINISHED` после расчёта) делает воркер (§8), они журнал админа не пишут | `TOURNAMENT_STATUS` |
| GET / POST | `/api/admin/tournaments/:id/rounds` | Раунды / создать слот (`index`, `lockAt`). `index` уже занят в турнире — 409 `ROUND_INDEX_TAKEN`; турнир `FINISHED` — 409 `ROUND_NOT_EDITABLE` | POST: `ROUND_CREATE` |
| PATCH | `/api/admin/rounds/:roundId` | (а) `{ "lockAt" }` — изменить `lockAt`: только в статусе `PENDING` (иначе 409 `ROUND_NOT_EDITABLE`) и не позже самого раннего `startsAt` не отменённых матчей раунда (иначе 422 `LOCK_AFTER_KICKOFF`). (б) `{ "postpone": true, "lockAt": "ISO" }` — **перенос** (SPEC §9 п.3), правила ниже | `ROUND_UPDATE` / `ROUND_POSTPONE` |
| PUT | `/api/admin/rounds/:roundId/matches` | `{ "matchIds": [...] }` — состав матчей раунда, **1–5 матчей** (иначе 400 `VALIDATION_ERROR`); только в `PENDING` (иначе 409 `ROUND_NOT_EDITABLE`), в т.ч. после переноса. 409 `MATCH_IN_OTHER_ROUND`, если матч уже в другом раунде (переносить матч между раундами одним запросом нельзя). 422 `LOCK_AFTER_KICKOFF`, если у матча `startsAt < lockAt`; 422 `SPORT_MISMATCH`, если `Match.sport` ≠ `Tournament.sport`; 422 `MATCH_NOT_PREDICTABLE` для `CANCELLED`/`FINISHED` матча. Исключённый матч получает `roundId = null`; прогнозы на него остаются в БД, но не учитываются в расчёте и лидерборде | `ROUND_MATCHES_SET` |

**Перенос раунда** (`PATCH /api/admin/rounds/:roundId` с `postpone: true`, SPEC §9 п.3), проверки по порядку:
1. Турнир раунда `FINISHED` или раунд `SETTLED` — 409 `ROUND_NOT_EDITABLE`. Разрешено для `PENDING` и `LOCKED` (в т.ч. `needsAdminDecision = true`).
2. `lockAt` обязателен (иначе 400 `VALIDATION_ERROR`); `lockAt <= Clock.now()` — 422 `LOCK_IN_PAST`; `lockAt` позже самого раннего `startsAt` **не отменённых** матчей раунда — 422 `LOCK_AFTER_KICKOFF` (если все матчи отменены, верхней границы нет).
3. Успех: `lockAt` = новое значение, `status = PENDING`, `postponedAt = Clock.now()`, `needsAdminDecision = false`; прогнозы не удаляются и снова принимаются/меняются до нового `lockAt`. Аудит `ROUND_POSTPONE`, `meta: { fromStatus, oldLockAt, newLockAt }`.
4. Если при следующем закрытии приёма все матчи раунда по-прежнему `CANCELLED`, воркер снова ставит `needsAdminDecision = true`.

### Matches + Manual Form
| Метод | Путь | Описание | Аудит |
|---|---|---|---|
| GET | `/api/admin/matches` | Мастер-таблица (фильтры: дата, спорт, лига, source, status, `roundId` / `unassigned=true`) | — |
| POST | `/api/admin/matches` | **Ручное создание** (fallback к провайдеру): `sport` (`FOOTBALL` \| `BASKETBALL`), `league`, `home`, `away`, `startsAt`, `homeLogoUrl?`, `awayLogoUrl?`; `source = MANUAL`, `roundId = null` до включения в раунд | `MATCH_CREATE` |
| POST | `/api/admin/uploads/logo` | Загрузка логотипа (multipart): только `image/png`, `image/jpeg`, `image/webp`, до 1 МБ (SVG запрещён — XSS); иначе 400 `VALIDATION_ERROR`. Лимит размера действует **независимо от заголовка `Content-Length`** (в т.ч. при `Transfer-Encoding: chunked` или заниженном заголовке): тело больше 1 МБ + 64 КБ на multipart-обвязку отклоняется 400 без буферизации сверх лимита. Ответ `{ "url": "..." }` (локальное хранилище — путь `/api/uploads/logos/<name>`, см. ниже; S3 — `S3_PUBLIC_BASE_URL/...`) | нет (исключение, см. выше) |
| POST | `/api/admin/matches/import` | Импорт из `SportsProvider` (API-Sports; на staging/preview — fake-провайдер, §7) `{ "sport", "league"?, "from", "to" }` (`to < from` — 400 `VALIDATION_ERROR`); повторный импорт не создаёт дублей (`provider + externalId`, `provider` = `api-sports:football` / `api-sports:basketball`). Ответ `{ "created", "updated", "skippedOverridden", "skippedLocked", "matchIds" }`. Сбой провайдера — 502 `PROVIDER_ERROR`; провайдер не зарегистрирован (production без `API_SPORTS_KEY`) — 404 `NOT_FOUND`, как выключенная функция | `MATCH_IMPORT` (одна запись на вызов, `meta.matchIds`; отдельная транзакция — исключение, см. «Аудит») |
| PATCH | `/api/admin/matches/:id` | Правка полей матча (`sport`, `league`, `home`, `away`, `startsAt`, логотипы); результат и статус — только через `cancel` / `override` | `MATCH_UPDATE` |
| POST | `/api/admin/matches/:id/cancel` | `status = CANCELLED`; пишет `overriddenBy` и `overriddenAt`; никто не выбывает из-за матча; раунд помечается `needsAdminDecision`, если отменены **все** его матчи. Повторный вызов идемпотентен (200, без новой записи журнала). Матч `SETTLED`-раунда — правила «Override в `SETTLED`-раунде» ниже | `MATCH_CANCEL` |
| POST | `/api/admin/matches/:id/override` | `{ "status"?: "SCHEDULED" \| "LIVE" \| "FINISHED", "winner"?: "HOME" \| "DRAW" \| "AWAY", "homeScore"?: int, "awayScore"?: int }` — ручной результат или повторная активация; `status = FINISHED` требует `winner`, `winner` без `FINISHED` — 400; `winner = DRAW` для `BASKETBALL` — 400; счёт, если передан, должен соответствовать `winner` (иначе 400); пишет `overriddenBy` и `overriddenAt`; пересчёт затронутого раунда выполняется один раз. Матч `SETTLED`-раунда — правила ниже | `MATCH_OVERRIDE` |

**Раздача логотипов (служебный роут, не админ).** `GET /api/uploads/logos/:name` — отдаёт файл, загруженный через `POST /api/admin/uploads/logo` в локальное хранилище (`UPLOADS_DIR/logos`, когда `S3_BUCKET` не задан; в режиме S3 URL ведут прямо в хранилище и роут не используется).
- Публичный: без сессии и без проверки роли (логотипы показываются игрокам и анонимам). Не JSON-эндпоинт, не пишет журнал, не входит в `/api/admin/*`.
- `name` — строго `^[a-f0-9]{32}\.(png|jpg|webp)$` (имя генерирует сервер при загрузке); иное имя (в т.ч. `..`, `/`, `.svg`) или отсутствующий файл — 404 `NOT_FOUND` в формате ошибки контракта.
- 200: тело — байты файла; `Content-Type` по расширению (`image/png`, `image/jpeg`, `image/webp`), `Cache-Control: public, max-age=31536000, immutable` (имя уникально, файл не меняется), `X-Content-Type-Options: nosniff`, `Content-Security-Policy: default-src 'none'; sandbox`.

**Override в `SETTLED`-раунде** (`override` и `cancel` матча, чей раунд `SETTLED`; SPEC §9 п.4):
1. Разрешено, только если раунд — **последний рассчитанный** (максимальный `index` среди `SETTLED`) в турнире и турнир **не `FINISHED`**. Иначе 409 `ROUND_RESETTLE_FORBIDDEN`, ничего не меняется.
2. `override` в `SETTLED`-раунде допускается только со `status = FINISHED` (с `winner`); `cancel`, после которого в раунде не осталось бы ни одного не отменённого матча, запрещён. Оба случая — 409 `ROUND_RESETTLE_FORBIDDEN`.
3. В той же транзакции раунд пересчитывается **с нуля** по базе «живые перед раундом» = участия `ALIVE` + участия `ELIMINATED` с `eliminationReason = ROUND` и `eliminatedInRound = Round.index`, кроме участий пользователей с `isBanned = true` (их и участия с причиной `BAN` пересчёт не трогает). Каждое участие базы получает итог по правилу расчёта (§8): «воскрешение» `ELIMINATED → ALIVE` (`eliminatedInRound = null`, `eliminationReason = null`) или выбывание `ALIVE → ELIMINATED`. Затем — проверка победителя (§8). Повторный такой же override ничего не меняет (идемпотентно); `meta` записи `MATCH_OVERRIDE` / `MATCH_CANCEL` содержит `resettledRoundId` и списки изменённых `entryId`.
4. Если следующий раунд уже `LOCKED`, у «воскресшего» в нём нет прогнозов — админ может перенести его (`postpone`), чтобы открыть приём.

### Users
| Метод | Путь | Описание | Аудит |
|---|---|---|---|
| GET | `/api/admin/users` | Email, `displayName`, кошелёк, `lastIp`, `deviceHash`, `isBanned`, `multiAccountFlag` (совпадение `lastIp` или `deviceHash` с другим аккаунтом, пустые значения не совпадают) | — |
| POST | `/api/admin/users/:id/ban` | `isBanned = true`, действует мгновенно (следующий же запрос игрока). В той же транзакции (SPEC §9 п.7, забаненный исключается из призов): все `ALIVE`- и `WINNER`-участия → `ELIMINATED`, `eliminationReason = BAN`, `eliminatedInRound` = `index` текущего незакрытого раунда турнира (`PENDING`/`LOCKED` с минимальным `index`; `null`, если нет); `PENDING`-выплаты пользователя **удаляются**, `PAID` не трогаются; `prizePerWinner` и выплаты других победителей не меняются (перераспределения нет). Ровно одна запись `USER_BAN`, `meta: { eliminatedEntryIds, deletedPayoutIds }`. Проверку победителя бан не запускает. Повтор для уже забаненного — 200 без записи. | `USER_BAN` |
| POST | `/api/admin/users/:id/unban` | `isBanned = false` (повтор — 200 без записи). Участия **не** восстанавливаются | `USER_UNBAN` |

### Payouts Queue
| Метод | Путь | Описание | Аудит |
|---|---|---|---|
| GET | `/api/admin/payouts` | Очередь: email, `displayName`, `walletAddress`, `amount`, `asset`, `status`, `paidAt`, `isBanned` пользователя | — |
| POST | `/api/admin/payouts/:id/mark-paid` | PENDING → PAID, `paidAt = Clock.now()`. Повторно — 409 `ALREADY_PAID`. Выплата, удалённая при бане, — 404 `NOT_FOUND`; пользователь забанен — 409 `PAYOUT_USER_BANNED`, **в т.ч. при гонке с баном** (бан закоммитился между чтением выплаты и её отметкой): если отметка не прошла, ответ выбирается по свежему состоянию — пользователь `isBanned` → 409 `PAYOUT_USER_BANNED`; выплаты нет → 404 `NOT_FOUND`; выплата уже `PAID` → 409 `ALREADY_PAID`. В гонке ничего не меняется и журнал не пишется | `PAYOUT_MARK_PAID` |

Создание выплаты (SPEC §9 п.1–2): в момент назначения `WINNER` (воркер после расчёта или ручной `FINISHED`, та же транзакция) система создаёт `Payout` (`PENDING`, снимок `walletAddress`), если у победителя есть кошелёк; если кошелька нет — создаётся при первом `PATCH /api/me` с кошельком. Забаненному выплата не создаётся. Не больше одной выплаты на (`userId`, `tournamentId`). Выплата только ручная (SPEC §7 п.5).
- `amount = Tournament.prizePerWinner = floor(prizePool × 100 / N) / 100`, где `N` — число назначенных `WINNER` на момент завершения турнира; значение фиксируется в транзакции завершения и не пересчитывается (бан победителя не увеличивает долю остальных, выплата, созданная позже при указании кошелька, берёт то же значение). Остаток от округления не распределяется. Пример: `prizePool = 100.01`, `N = 2` → `50.00` каждому.
- `asset` — из конфига `packages/shared` (`"USDT"`), в БД не хранится.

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
Доступен **только** при `APP_ENV=staging` или `APP_ENV=preview` и только админу (не-админ — 403 `FORBIDDEN`). При `APP_ENV=development` или `APP_ENV=production` все пути отвечают 404 — роуты не регистрируются/не отвечают ещё до проверки сессии. Отсутствующий или невалидный `APP_ENV` (не из `development|staging|preview|production`, в т.ч. опечатка) — ошибка конфигурации: `loadConfig` (Zod, `packages/shared/src/config.ts`) бросает ошибку при старте и сервис (web, worker) не стартует (fail-fast, тоже fail-closed: симулятор недоступен). HTTP-контракта для этого случая нет.

| Метод | Путь | Описание |
|---|---|---|
| POST | `/api/staging/simulator/clock` | `{ "now": "ISO" }` или `{ "shiftSeconds": 3600 }` — сдвинуть/задать время `Clock`; сразу ставит в очередь задачу «tick» воркера (закрытие раундов с `lockAt <= now`, расчёт готовых раундов), т.к. отложенные задачи BullMQ живут по реальному времени |
| POST | `/api/staging/simulator/clock/reset` | Вернуть реальное время |
| POST | `/api/staging/simulator/matches/:id/result` | `{ "status": "FINISHED" \| "CANCELLED", "winner"?: "HOME" \| "DRAW" \| "AWAY", "homeScore"?: int, "awayScore"?: int }` — принудительный исход; проходит через ту же доменную логику и валидацию, что `cancel` / `override` (в т.ч. `overriddenBy` = вызывающий админ и запись `AdminAuditLog` `MATCH_CANCEL` / `MATCH_OVERRIDE` с `meta.via = "simulator"`) |
| POST | `/api/staging/simulator/rounds/:roundId/settle` | Запустить расчёт раунда (проверка идемпотентности повторным вызовом), включая проверку победителя (§8). Для уже `SETTLED`-раунда — ничего не меняет (пересчёт только через override) |
| PUT | `/api/staging/simulator/provider/fixtures/:externalId` | Задать, что вернёт fake-`SportsProvider` для матча: `{ "sport", "league", "home", "away", "startsAt": "ISO" \| null, "status", "winner"?, "homeScore"?, "awayScore"? }` (`status` — статус в терминах провайдера, в т.ч. `POSTPONED`, `SUSPENDED`, `ABANDONED`, `CANCELLED`, `AWARDED`; `startsAt = null` — новое время неизвестно). Состояние fake-провайдера хранится вне схемы БД (Redis) |
| POST | `/api/staging/simulator/provider/sync` | Синхронно выполнить одну итерацию воркера синка против fake-провайдера. Ответ `{ "created": n, "updated": n, "skippedOverridden": n, "skippedLocked": n }` (`skippedLocked` — матчи `SETTLED`-раундов и матчи, ранее отменённые синком) |
| POST | `/api/staging/simulator/seed` | Пересоздать фиксированный набор тестовых данных (см. ниже). Ответ: `{ "now": "ISO", "ids": { ... } }` |
| POST | `/api/staging/simulator/login-as` | `{ "userId": "..." }` — выдать вызывающему сессию указанного **не-админа** из seed (для E2E). Для админа-цели — 403 |

**fake-`SportsProvider`.** При `APP_ENV=staging|preview` воркер синка и `POST /api/admin/matches/import` используют реализацию `FakeSportsProvider` (`provider = "fake"`); реальный API-Sports на preview не вызывается. В любом другом `APP_ENV` fake-провайдер не регистрируется. Это реализация интерфейса `SportsProvider`, а не отдельная логика синка — проверяется тот же код.

**Набор `seed` (фиксированный, детерминированный).** Удаляет все игровые данные и всех пользователей с `role = PLAYER`; пользователи `ADMIN` (в т.ч. вызывающий) сохраняются. Ставит `Clock` на `now = 2027-03-10T12:00:00Z` (или на `{ "now" }` из тела; все даты ниже — относительно `now`). Создаёт:

| Ключ в `ids` | Данные |
|---|---|
| `users.p1`, `users.p2` | PLAYER, email есть, `ALIVE` в `tRunning`; `p1` пришёл по `links.seed`, `p1.displayName = "SeedAlpha"`, у `p2` `displayName = null` (публичное имя `Player-…`); прогнозы в `tRunR1` без `skillScore` |
| `users.p3`, `users.p4` | PLAYER, одинаковый `deviceHash = "seed-device-shared"` (мультиакк-флаг, E2E-09) |
| `users.p5`, `users.p6` | PLAYER, одинаковый `lastIp = "203.0.113.7"` |
| `users.p7` | PLAYER, `displayName = "SeedWinner"`, `walletAddress` задан, `Entry = WINNER` в `tFinished`, `Payout` `PENDING` (`payouts.p7`, `amount = 50.00` = `tFinished.prizePerWinner`, `asset = "USDT"`) |
| `users.p8` | PLAYER **без email** (как вход через Telegram: `Account` `provider = "telegram"`, `providerAccountId = "900000008"`), без кошелька, `Entry = WINNER` в `tFinished`, выплаты нет (создаётся при первом указании кошелька, E2E-07) |
| `tournaments.tDraft` | `DRAFT`, FOOTBALL |
| `tournaments.tOpen` | `OPEN`, FOOTBALL; раунд `rounds.tOpenR1` (`PENDING`, `lockAt = now+1d`) с матчем `startsAt = now+1d+6h` |
| `tournaments.tOpenBasket` | `OPEN`, BASKETBALL; раунд `rounds.tBasketR1` (`PENDING`, `lockAt = now+4h`) с матчем `matches.basket1` (`startsAt = now+5h`, SCHEDULED) |
| `tournaments.tRunning` | `RUNNING`, FOOTBALL, `prizePool = 50.00`; `rounds.tRunR1` `SETTLED` (матчи `matches.r1m1` `winner = HOME` и `matches.r1m2` `winner = AWAY`, оба `FINISHED`, `startsAt = now−18h`; `p1` и `p2` угадали оба); `rounds.tRunR2` `PENDING`, `lockAt = now+2h`, матчи `matches.r2m1`, `matches.r2m2` (`startsAt = now+3h`, SCHEDULED) |
| `tournaments.tFinished` | `FINISHED`, FOOTBALL, `prizePool = 100.01`, `prizePerWinner = 50.00`; 1 раунд `SETTLED` (`rounds.tFinR1`), матч `startsAt = now−5d`; победители `p7` и `p8` (оба выбыли в последнем раунде, у обоих 0 точных `skillScore` — равный тайбрейк → делят приз) |
| `matches.pendingToday` | без раунда, `startsAt = now−1h`, `SCHEDULED` |
| `matches.liveToday` | без раунда, `startsAt = now−30m`, `LIVE` |
| `matches.pendingYesterday` | без раунда, `startsAt = now−20h`, `SCHEDULED` |
| `matches.cancelledToday` | без раунда, `startsAt = now+6h`, `CANCELLED` |
| `matches.fake1` | FOOTBALL, без раунда, `source = API`, `provider = "fake"`, `externalId = "fake-1"`, `startsAt = now+1d`; та же запись заведена в fake-провайдере |
| `links.seed` | `TrackingLink` `code = "SEED1"`, `campaign = "Seed"` |

Ожидаемые KPI сразу после `seed` (BE-20): `totalUsers` = число ADMIN + 8; `activeTournaments` = 3; `todaysFixtures` = 5 (`r2m1`, `r2m2`, `basket1`, `pendingToday`, `liveToday`); `pendingResults` = 3 (`pendingToday`, `liveToday`, `pendingYesterday`).

## 8. Фоновые задачи (worker, не HTTP)
- Синк матчей из `SportsProvider` (API-Sports: API-Football и API-Basketball; fake на staging/preview). Не перезаписывает статус/результат матча, у которого `overriddenAt` не `null` (ручное решение админа приоритетно), матча `SETTLED`-раунда и матча, уже отменённого синком.
- **Маппинг статусов провайдера** (SPEC §9 п.8): scheduled / not started → `SCHEDULED`; in play (таймы, перерыв, овертайм) → `LIVE`; finished (в т.ч. после овертайма / пенальти — победитель по итоговому результату провайдера) → `FINISHED` с `winner` и счётом; **cancelled / abandoned / awarded без результата → `CANCELLED`** (никто не выбывает; раунд с одними отменёнными матчами → `needsAdminDecision = true`).
  - **postponed / suspended:** если провайдер дал новое время и оно `≤ originalStartsAt + postponeGraceHours` (конфиг `packages/shared`, `48`; `originalStartsAt` записывается из текущего `startsAt` при первом переносе) — матч `SCHEDULED`, `startsAt` = новое время; если при этом новый `startsAt < Round.lockAt` — раунд получает `needsAdminDecision = true` (не закрывается и не рассчитывается до `postpone` админом). Иначе (позже порога или время неизвестно) → `CANCELLED`.
  - `overriddenBy`/`overriddenAt` синк не ставит; матч, ставший `CANCELLED` по синку, синк больше не меняет — вернуть может только админ через override. Таблица кодов API-Sports → статус — константа в `packages/shared`, покрыта unit-тестом (в т.ч. граница ровно 48 ч).
- **Закрытие приёма** прогнозов в `lockAt` (раунд → `LOCKED`), время — по `Clock`. Если все матчи раунда `CANCELLED` — `needsAdminDecision = true`. Раунд, уже имеющий `needsAdminDecision = true` из-за переноса матча раньше `lockAt`, не закрывается. Если турнир раунда `OPEN` — в той же транзакции турнир → `RUNNING`. Раунды турниров `DRAFT`/`FINISHED` не обрабатываются.
- **Расчёт раунда** после завершения всех его не отменённых матчей (раунд → `SETTLED`, выбывание); раунд с `needsAdminDecision = true` не рассчитывается и никого не выбивает. Все задачи идемпотентны.
- Правило расчёта (SPEC §2.2): по каждому `ALIVE`-участию берутся все не `CANCELLED` матчи раунда; нет прогноза хотя бы на один — `ELIMINATED` (пропуск = выбытие); хотя бы один `pick ≠ winner` — `ELIMINATED`; иначе остаётся `ALIVE`. Выбывшим: `eliminatedInRound = Round.index`, `eliminationReason = ROUND`. `skillScore` на выбывание не влияет. Покрывается unit-тестами Vitest (AGENTS §8).
- **Проверка победителя** (SPEC §9 п.1) — в той же транзакции сразу после расчёта (и после пересчёта по override): `A` = число `ALIVE` в турнире.
  - `A = 1` → участие `WINNER`, турнир `FINISHED`;
  - `A = 0` → кандидаты = участия, бывшие `ALIVE` перед этим расчётом (выбыли в этом раунде с `eliminationReason = ROUND`); турнир `FINISHED`; если кандидатов нет — `FINISHED` без победителей;
  - `A ≥ 2` → без изменений (турнир остаётся `RUNNING`, даже если раундов `PENDING`/`LOCKED` больше нет). Ручной `FINISHED` — кандидаты = все `ALIVE`.
  - **Тайбрейк кандидатов:** `WINNER` — кандидаты с максимальным числом точно угаданных `skillScore` в турнире (по `Match.homeScore`/`awayScore`, только матчи раундов турнира); при равенстве — все равные. Остальные кандидаты → `ELIMINATED`, `eliminationReason = ROUND`, `eliminatedInRound` = индекс рассчитанного раунда (при ручном `FINISHED` — последнего `SETTLED`, `null`, если его нет). У `WINNER` `eliminatedInRound = null`, `eliminationReason = null`.
  - При назначении `WINNER` фиксируется `Tournament.prizePerWinner` и создаются выплаты (§6 «Создание выплаты»). Покрывается unit-тестами Vitest: `A = 1`, `A = 0` (тайбрейк: один лучший / делёж при равенстве), `A ≥ 2` без раундов, ручной `FINISHED` с тайбрейком, повторный запуск, пересчёт с «воскрешением».
