# docs/API_CONTRACT.md — базовый контракт API

Статус: **Gate 0: технические правки GGG-4 + решения Owner из GGG-1 (SPEC §7) + решения CTO по SPEC §9 и выбор Auth.js v5 (GGG-8) + закрытие пробелов Admin API (GGG-28) + заголовок `X-Server-Now` (GGG-30) + Match Center: соревнования, квота провайдера, карточка матча, массовые действия, конструктор раунда (GGG-117, SPEC §10) + публичные данные главной v2 (GGG-148, §4.1) + публичный список `RUNNING`-турниров и уточнения порядка §4.1 (GGG-162) + live, сетка, мастер турнира и прогресс (GGG-164, SPEC §11) + Phase 2: очки, сезоны, месячный лидерборд и антифрод (GGG-165, SPEC §12; §2.2, §6 «Очки, сезоны и антифрод»).** Владелец: Architect / Spec-Keeper — единственный, кто меняет контракт (через PR на спеку).
Backend реализует, Frontend интегрируется строго по контракту (не придумывает эндпоинты), QA пишет проверки по нему.
Открытых пометок «ждёт Owner» нет: вопросы SPEC §9 закрыты решениями CTO (автопилот, GGG-7).

## Общие правила
- Next.js Route Handlers под префиксом `/api`. JSON, UTF-8. Даты — ISO 8601 в UTC.
- Все тела запросов и query-параметры валидируются Zod. Общие типы запросов/ответов — в `packages/shared`.
- Аутентификация — сессия Auth.js v5 (httpOnly cookie, JWT-стратегия, см. §1). Админ-эндпоинты требуют `role = ADMIN`.
- `role` и `isBanned` проверяются **по БД на каждом запросе**, а не из содержимого сессии/JWT — бан и снятие роли действуют мгновенно.
- **Устройство и сигналы антифрода (GGG-165, SPEC §12.5).** Клиент (web) при первом визите генерирует UUID v4, хранит его в `localStorage` (ключ `lp.deviceId`) и отправляет заголовком `x-device-id` (`DEVICE_ID_HEADER`, Zod `deviceIdSchema`: 8–128 символов) в **каждом** запросе `/api/*`. Каждый авторизованный запрос (`requireUser`) пользователя с `role = PLAYER` (сигналы админов не пишутся) кроме обновления `lastIp`/`deviceHash` делает upsert `AccountSignal` по `(userId, kind, value)`: `IP` — по чистой функции `clientIpForSignal` (`packages/shared/src/antifraud.ts`, unit-тесты), **fail-closed**: (а) только при **явном** `APP_ENV = staging` или `preview` — IP берётся **только** из заголовка `x-sim-client-ip` (`SIM_CLIENT_IP_HEADER`; нет или не IP — IP-сигнал не пишется; `x-forwarded-for` не читается) — все сессии QA идут с одного адреса, без этого шва любые `login-as` склеивались бы в один кластер; (б) при любом другом `APP_ENV` (`production`, `development`; незаданный `APP_ENV` web не запускает, §9 п.11, но функция и в этом случае заголовок игнорирует) `x-sim-client-ip` **игнорируется**, IP = элемент `[len − TRUSTED_PROXY_HOPS]` списка `x-forwarded-for` (правые `TRUSTED_PROXY_HOPS` элементов дописали доверенные прокси, всё левее присылает клиент и не используется — иначе можно «пришить» аккаунт к чужому IP). `TRUSTED_PROXY_HOPS` — env в типизированном конфиге (`configSchema`, Zod, целое 0–5, по умолчанию `1` — один прокси Railway; Backend сверяет с фактической цепочкой Railway при реализации). Нет заголовка, элементов меньше `TRUSTED_PROXY_HOPS`, `TRUSTED_PROXY_HOPS = 0` или значение не IP — IP-сигнал **не пишется** (адрес сокета и левые элементы не используются). `lastIp` (флаг MVP в Users) этим правилом не меняется; `DEVICE` — хеш `x-device-id` (тот же, что `User.deviceHash` при наличии заголовка; fallback UA + язык сигналом **не** пишется); новый — `firstSeenAt = lastSeenAt = Clock.now()`, существующий — `lastSeenAt` обновляется, только если старше `ANTIFRAUD_CONFIG.signalTouchMinutes` (60). `WALLET` пишется в `PATCH /api/me` (`normalizeWallet`). Сбой записи сигнала логируется и запрос не роняет. Значения сигналов не отдаются нигде, кроме админских эндпоинтов антифрода (§6).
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
| 404 | Объект не найден (в т.ч. турнир в `DRAFT` для игрока — и чтение, и `join`), симулятор выключен или `SportsProvider` не зарегистрирован (функции провайдера выключены) |
| 409 | Конфликт состояния (повторная отметка PAID, выплата забаненному, выплата на удержании, итоги сезона до конца месяца или повторно, дубль кода трекинг-ссылки, недопустимый переход статуса, уже участвует, правка раунда не в `PENDING`, пересчёт не последнего / завершённого раунда, дубль `index` раунда, матч уже в другом раунде) |
| 422 | Корректировка очков в минус ниже нуля (GGG-165), прогноз после `lockAt`, игрок выбыл, матч не в этом раунде / отменён, исход недопустим для вида спорта, нарушен инвариант `lockAt` (в т.ч. перенос в прошлое) или вида спорта, лимит 5 матчей раунда при добавлении, resync ручного матча, неизвестный сезон соревнования |
| 429 | Исчерпан дневной бюджет запросов к `SportsProvider` (`PROVIDER_QUOTA_EXHAUSTED`, GGG-117) |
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
| `PAYOUT_ON_HOLD` | 409 | GGG-165: `mark-paid` выплаты на удержании (или поставленной на удержание этой же попыткой, §6 «Payouts Queue») |
| `PAYOUT_NOT_ON_HOLD` | 409 | GGG-165: `release-hold` выплаты, которая не на удержании |
| `SEASON_NOT_ENDED` | 409 | GGG-165: `POST /api/admin/seasons/:seasonId/finalize` до конца месяца (`Clock.now() <` начала следующего) |
| `SEASON_ALREADY_FINALIZED` | 409 | GGG-165: повторный `finalize` сезона |
| `DUPLICATE_CODE` | 409 | Код трекинг-ссылки уже занят |
| `TRACKING_LINK_IN_USE` | 409 | Удаление ссылки с регистрациями |
| `DISPLAY_NAME_TAKEN` | 409 | `PATCH /api/me`: ник уже занят другим пользователем (сравнение без учёта регистра) |
| `ROUND_NOT_EDITABLE` | 409 | Админ меняет `lockAt` или состав матчей раунда в статусе `LOCKED` / `SETTLED`; `DELETE /api/admin/rounds/:roundId` у турнира не в `DRAFT` (GGG-164); перенос `SETTLED`-раунда; любая правка раунда турнира в `FINISHED` |
| `ROUND_INDEX_TAKEN` | 409 | `POST /api/admin/tournaments/:id/rounds`: раунд с таким `index` в турнире уже есть (в т.ч. при гонке — по ошибке уникальности `(tournamentId, index)`, не 500) |
| `MATCH_IN_OTHER_ROUND` | 409 | `PUT /api/admin/rounds/:roundId/matches`: матч уже входит в **другой** раунд (`Match.roundId` не `null` и ≠ `roundId`); сначала его надо исключить из того раунда |
| `TOO_MANY_STREAMS` | 429 | GGG-164: `GET /api/tournaments/:id/live` сверх лимита одновременных потоков (§2.1 «Поток», п.7); клиент сразу переходит на polling |
| `TOURNAMENT_NOT_READY` | 409 | GGG-164: `POST /api/admin/tournaments/:id/publish` при блокерах готовности; `details.blockers` — те же элементы, что `blockers` в `GET .../readiness` (§6 «Мастер турнира и прогресс раундов») |
| `ROUND_RESETTLE_FORBIDDEN` | 409 | `override` / `cancel` матча `SETTLED`-раунда, который не последний рассчитанный в турнире, или турнир `FINISHED`; в `SETTLED`-раунде override со `status ≠ FINISHED` или `cancel` последнего не отменённого матча (SPEC §9 п.4) |
| `ROUND_LOCKED` | 422 | Прогноз при `Clock.now() >= lockAt` (только игровой эндпоинт прогнозов) |
| `IDEMPOTENCY_CONFLICT` | 409 | GGG-165: `POST /api/admin/users/:id/points/adjust` — `requestId` уже использован этим пользователем с другим `amount` / `note` |
| `POINTS_BALANCE_NEGATIVE` | 422 | GGG-165: `POST /api/admin/users/:id/points/adjust` с `amount < 0`, после которого баланс стал бы `< 0` |
| `ENTRY_ELIMINATED` | 422 | Прогноз по участию не в статусе `ALIVE` (выбыл, в т.ч. по бану, или уже `WINNER`) |
| `MATCH_NOT_IN_ROUND` | 422 | `matchId` не принадлежит раунду |
| `MATCH_NOT_PREDICTABLE` | 422 | Прогноз на матч в статусе `CANCELLED` / `FINISHED` |
| `LOCK_AFTER_KICKOFF` | 422 | `lockAt` позже `startsAt` самого раннего (не отменённого) матча раунда |
| `LOCK_IN_PAST` | 422 | Перенос раунда с новым `lockAt <= Clock.now()` |
| `PICK_NOT_ALLOWED` | 422 | `pick = DRAW` на матч `BASKETBALL` (SPEC §2.3) |
| `SPORT_MISMATCH` | 422 | Матч другого вида спорта добавляется в раунд турнира |
| `MATCH_NOT_RESCHEDULABLE` | 409 | Перенос времени матча не в статусе `SCHEDULED` (GGG-117) |
| `ROUND_MATCH_LIMIT` | 422 | `POST /api/admin/rounds/:roundId/matches/add`: после добавления в раунде было бы больше 5 матчей (GGG-117) |
| `MATCH_NOT_FROM_PROVIDER` | 422 | Resync матча без `provider`/`externalId` (`MANUAL`) или чужого провайдера (напр. `fake` при API-Sports) (GGG-117) |
| `COMPETITION_SEASON_UNKNOWN` | 422 | «Синхронизировать сейчас»: у соревнования нет `currentSeason`, и провайдер не сообщил текущий сезон (GGG-117) |
| `PROVIDER_QUOTA_EXHAUSTED` | 429 | Запрос к провайдеру не выполнен: исчерпан дневной бюджет (§8 «Квота»). Каталог, track, sync соревнования, resync, импорт. Данные матчей не меняются (GGG-117) |
| `INTERNAL_ERROR` | 500 | Непредвиденная ошибка (логируется сервером); текст без деталей |
| `PROVIDER_ERROR` | 502 | `POST /api/admin/matches/import` (и с GGG-117 — каталог, track, sync соревнования, resync матча): `SportsProvider` не ответил, ответил не-2xx или вернул ошибки в теле. Текст без деталей провайдера (детали — в лог сервера). Данные не меняются: фикстуры запрашиваются до любой записи в БД |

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
| GET | `/api/me` | Текущий пользователь: `id, email, displayName, publicName, role, walletAddress, isBanned, qualifiedAt`, `trackingLink: { code } \| null`, его участия (`tournamentId, status, eliminatedInRound, eliminationReason`), его выплаты (`kind` (`TOURNAMENT` \| `SEASON`, GGG-165), `tournamentId` \| `null`, `seasonId` \| `null`, `amount, asset, status, paidAt`; удержание игроку не отдаётся) — для экрана Profile / Wallet |
| PATCH | `/api/me` | Обновить `walletAddress` и/или `displayName` (оба опциональны, минимум одно поле). `walletAddress` — формат валидирует Zod. `displayName` — ник `^[A-Za-z0-9_]{3,24}$`, `null` — сбросить; иначе 400 `VALIDATION_ERROR`. Ник уникален без учёта регистра (`displayNameKey = lower(displayName)`, `@unique`): занят другим — 409 `DISPLAY_NAME_TAKEN` (в т.ч. при гонке — по ошибке уникальности, не 500); свой же ник в другом регистре — 200. Уже созданный `Payout` хранит снимок кошелька и этим запросом не меняется. Первая установка кошелька у `WINNER` без выплаты создаёт `Payout` (§6, Payouts Queue); GGG-165: так же — у победителя сезона (`SeasonPrize`) без выплаты (забаненному выплата не создаётся ни турнира, ни сезона); новая / сменённая `walletAddress` пишет сигнал `WALLET` (§6 «Очки, сезоны и антифрод», «Сигналы»), созданная выплата сразу проверяется на кластер (удержание `CLUSTER`) |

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

## 2.1 Сетка турнира и live (GGG-164, SPEC §11.1–11.3)
Схемы — `packages/shared/src/schemas/live.ts`. Сессия **не обязательна** (без сессии `my = null`, `isMe = false`); забаненный игрок читает так же, как остальные. `DRAFT` или нет турнира — 404 `NOT_FOUND`. Ответы персональные: `Cache-Control: no-store`, серверного кеша нет. Все времена — по `Clock.now()`; в теле `serverNow` = то же значение, что `X-Server-Now`. **Без PII:** игрок виден только как `publicName`; `email`, `User.id`, `Entry.id`, кошелёк, IP, `deviceHash`, `name`/`image`, а также `provider*`, `externalId`, `overriddenBy`/`overriddenAt` не отдаются (схемы `.strict()`).

| Метод | Путь | Описание |
|---|---|---|
| GET | `/api/tournaments/:id/grid` | Снимок сетки (`tournamentGridResponseSchema`): турнир, все раунды по `index` ↑ с матчами (вкл. `CANCELLED`, `startsAt` ↑, `id` ↑), `my`. `:id` — `id` или `slug` |
| GET | `/api/tournaments/:id/rounds/:roundId/picks` | Пики игроков раунда (`roundPicksResponseSchema`), пагинация `?limit=&cursor=` (§ «Общие правила»). Раунд не из этого турнира — 404 |
| GET | `/api/tournaments/:id/live` | Поток **SSE** (`text/event-stream`) — правила ниже |

**Определения (общие для сетки, пиков и прогресса §6):**
- **В игре в раунде `r`** (`inPlay`) — участия турнира со `status ∈ {ALIVE, WINNER}` или `ELIMINATED` с `eliminatedInRound ≥ r.index`. Участие `ELIMINATED` с `eliminatedInRound = null` (бан без незакрытого раунда, SPEC §9 п.7) не входит ни в один раунд.
- Только у `SETTLED`-раунда (иначе `null`): `eliminatedCount` — `ELIMINATED`, `eliminationReason = ROUND`, `eliminatedInRound = r.index`; `bannedCount` — то же с `BAN`; `survivedCount = inPlay − eliminatedCount − bannedCount`.
- `aliveCount` / `totalCount` — как в `GET /api/tournaments` (`ALIVE` / все участия). `currentRoundId` — как `currentRound` (§2). `winners` — участия `WINNER` (`publicName`, порядок `publicName` ↑); пусто, пока турнир не `FINISHED`.
- **Фаза, `holdReason`, `picksOpen`, `picksRevealed`** — функции `computeRoundPhase`, `computeHoldReason`, `arePicksOpen`, `arePicksRevealed` (SPEC §11.2 п.3, §11.3). `picksOpen` совпадает с правилом приёма §3 п.2 (пауза приём не закрывает). Все четыре учитывают статус турнира (`tournamentStatus` во входе): у `FINISHED` не рассчитанный раунд — `phase = CLOSED`, `picksOpen = false`, `picksRevealed = true`. Пауза после `lockAt` снова скрывает пики — осознанно (SPEC §11.2 п.7).
- **`picks` матча** (`gridPicksSchema`): `total` — число учитываемых прогнозов на матч (как `predictions.total` карточки матча §6); `HOME`/`DRAW`/`AWAY` — только если `picksRevealed` раунда, иначе `null` и `revealed = false`. До `lockAt` распределение 1/X/2 не выводится ни в одном ответе игроку, в т.ч. в событиях SSE.
- **Счёт:** `homeScore`/`awayScore` — `null` у `SCHEDULED`/`CANCELLED`; у `LIVE` — последнее записанное синком (или `null`); у `FINISHED` — итог (может быть `null`). `winner` — только у `FINISHED`. Свежесть счёта ограничена синком (§8, SPEC §10.3–10.4).
- **`originalStartsAt`** — `Match.originalStartsAt` (≠ `startsAt` → матч перенесён, SPEC §11.3). **`league`** — `Competition.name`, если матч привязан к соревнованию, иначе `Match.league`.
- **`my`** (участие текущего пользователя в турнире; нет сессии или участия — `null`): `status`, `eliminatedInRound`, `eliminationReason` и по каждому раунду `result` (`computeMyRoundResult`) и по каждому матчу `pick`, `skillScore`, `outcome` (`computeMyMatchOutcome`) — правила SPEC §11.2 п.4–5:
  - `result`: `ELIMINATED` с `eliminatedInRound < r.index` или `= null` → `OUT`; `eliminatedInRound = r.index` → `BANNED` (причина `BAN`) / `ELIMINATED` (причина `ROUND`); `WINNER` → `WON` для последнего `SETTLED`-раунда турнира, `SURVIVED` для прочих `SETTLED`, `OUT` для не рассчитанных; иначе (`ALIVE` или выбыл позже) → `SURVIVED` у `SETTLED`, `PENDING` у прочих.
  - `outcome`: `result = OUT` → `NOT_IN_PLAY`; матч `CANCELLED` → `VOID`; прогноз есть: матч `FINISHED` → `CORRECT` (`pick = winner`) / `WRONG`, иначе `PENDING`; прогноза нет: `picksOpen` → `OPEN`, `result = BANNED` → `NOT_IN_PLAY`, иначе `MISSED`.

**Пики игроков раунда** (`GET .../rounds/:roundId/picks`): `revealAt = lockAt`; `revealed = arePicksRevealed(round)`. Не раскрыто — 200 с `items: []`, `nextCursor: null` (не 403: клиент показывает «пики откроются в …»). Раскрыто — строки по участиям «в игре» раунда, порядок `Entry.createdAt` ↑, `Entry.id` ↑ (курсор непрозрачный): `publicName`, `isMe`, `result` (как `my.rounds[].result` для этого участия), `picks` — по каждому матчу раунда (`startsAt` ↑, `id` ↑) выбор или `null`. После переноса раунда в будущее (`lockAt > now`) снова не раскрыто.

**Поток `GET /api/tournaments/:id/live` (SSE):**
1. Ответ `200`, `Content-Type: text/event-stream`, `Cache-Control: no-store`, `X-Accel-Buffering: no`; первая строка `retry: 3000` (`LIVE_TIMING.retryMs`). Ошибка доступа (404) — обычным JSON-ответом контракта до открытия потока. Сессия читается один раз при открытии.
2. События (`event:` + одна строка `data:` с JSON; данные — `LIVE_EVENT_DATA_SCHEMAS[event]`, у каждого есть `serverNow`):

| `event` | Когда | `data` |
|---|---|---|
| `snapshot` | Сразу после открытия; после изменения раунда/турнира (закрытие приёма, пауза, перенос, расчёт, пересчёт, состав раунда, статус турнира, сдвиг часов симулятора) | Полный снимок = тело `GET .../grid` для этого пользователя |
| `match` | Изменился матч раунда турнира (синк, override, resync, перенос времени, отмена, симулятор), а состояние раунда не изменилось | `{ serverNow, roundId, match, my }` — `match` как в сетке, `my` — мой пик/исход по матчу или `null` |
| `tournament` | Изменились только счётчики участий (вступление) | `{ serverNow, aliveCount, totalCount }` |
| `ping` | Раз в 15 с (`LIVE_TIMING.pingSeconds`) | `{ serverNow }` |

3. Изменения одного турнира объединяются в окне 1 с (`debounceMs`); если сомнение, что изменилось, — шлётся `snapshot`. Порядок событий для клиента: применять по порядку получения; `snapshot` заменяет всё состояние. `id:` событий не задаётся, `Last-Event-ID` игнорируется: после переподключения всегда новый `snapshot`.
4. Сервер закрывает поток не позже чем через 600 с (`streamMaxSeconds`); клиент переподключается, доступ проверяется заново. Изменение доходит до открытого потока не позже 5 с после коммита (`maxDeliverySeconds`).
5. **Fallback клиента** (SPEC §11.1 п.4): нет `EventSource`, нет первого события за 10 с, 3 ошибки подключения подряд или тишина (в т.ч. без `ping`) дольше 45 с → `GET .../grid` каждые 15 с, повтор SSE через 300 с. Константы — `LIVE_TIMING`.
6. Источник изменений — Redis pub/sub (§8 «Live-публикация»); web держит одну подписку на процесс и раздаёт события открытым потокам своего процесса.
7. **Лимиты потоков:** не больше `LIVE_LIMITS.maxStreamsPerIp = 5` одновременных потоков с одного IP (по `X-Forwarded-For` доверенного прокси) и `LIVE_LIMITS.maxStreamsPerProcess = 2000` на процесс web; сверх лимита — 429 `TOO_MANY_STREAMS` JSON-ответом до открытия потока, клиент переходит на polling (п.5) без повторов SSE до `sseRetryAfterFallbackSeconds`. Счётчики — в памяти процесса, освобождаются при закрытии потока.

## 2.2 Очки и сезоны (игрок, GGG-165, SPEC §12.1–12.3)
Схемы — `packages/shared/src/schemas/points.ts`, функции — `packages/shared/src/points.ts`. Время — `Clock.now()`. Ответы без PII (только `publicName`), `User.id` других игроков не отдаётся.

| Метод | Путь | Описание |
|---|---|---|
| GET | `/api/seasons` | Без сессии. `seasonsResponseSchema`: `current` и `items` — сезоны от текущего до самого раннего месяца с записями журнала (`listSeasonIds`), новые сверху; элемент `{ id: "YYYY-MM", startsAt, endsAt, status: ACTIVE \| ENDED \| FINALIZED }` (`endsAt` — начало следующего месяца, не входит) |
| GET | `/api/seasons/:seasonId/leaderboard` | Без сессии (с сессией — `isMe` и `me`). `seasonId` не `YYYY-MM` — 400; сезон в будущем или раньше самого раннего в `/api/seasons` — 404. Пагинация `limit`/`cursor` (общие правила). `seasonLeaderboardResponseSchema`: `season`, `items[]` `{ rank, publicName, points, isMe, prize: { amount, asset } \| null }`, `me: { rank \| null, points } \| null` (без сессии — `null`; `rank = null` — меня нет в рейтинге). Правила рейтинга и тайбрейк — ниже |
| GET | `/api/me/points` | Только с сессией (401). Забаненный тоже может читать. `mePointsResponseSchema`: `balance` (сумма журнала), `season: { id, points, rank \| null }` (текущий сезон), `items[]` — мой журнал, новые сверху (`createdAt` ↓, `id` ↓), пагинация: `{ id, amount, reason, sourceType, isCorrection, seasonId, context: { tournamentId, tournamentName, roundIndex \| null } \| null, createdAt }`. У `ADMIN_ADJUSTMENT` `context = null`, текст причины админа игроку **не** отдаётся |

**Рейтинг сезона** (`rankSeason`, SPEC §12.3): по каждому пользователю `points = SUM(amount)` записей с этим `seasonId`, `reachedAt = MAX(createdAt)` его записей сезона; в рейтинг входят `points > 0` и `isBanned = false` (на момент запроса); порядок — `points` ↓, `reachedAt` ↑, `User.id` ↑; `rank` = позиция 1..N (уникальна). `prize`: у `ACTIVE` и `ENDED` — сумма `SEASON_PRIZES` для `rank ≤ N` («в зоне призов»); у `FINALIZED` — только у строк пользователей, имеющих `SeasonPrize` этого сезона (их сумма), у остальных `null`.
`isCorrection` — запись не первая в своём слоте (`idempotencyKey` оканчивается не на `#1`). `context` для `ROUND`-источника — турнир раунда и `Round.index`; для `TOURNAMENT` — турнир, `roundIndex = null`.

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
| GET | `/api/tournaments/:id/leaderboard` | Позиции: `userId`, `publicName` (`displayName` или `Player-<первые 6 символов id>`; email не отдаётся и не маскируется), угаданные прогнозы, пройденные раунды, точные `skillScore`, `status` (ALIVE / ELIMINATED / WINNER); `aliveCount` / `totalCount`. Порядок: пройденные раунды ↓, угаданные прогнозы ↓, тайбрейк — точные `skillScore` ↓ (SPEC §2.5); при равенстве всех трёх — `Entry.createdAt` ↑ (раньше вступил — выше), затем `Entry.id` ↑ (только порядок строк, GGG-162). `position` у строк, равных по трём метрикам, общая (`1, 1, 3`). Учитываются только прогнозы на матчи, входящие в раунды турнира. `DRAFT` — 404 |

Лидерборд **только по турниру**; глобального лидерборда в MVP нет (SPEC §9 п.10).

## 4.1 Public: данные главной (GGG-148, эпик GGG-146)
Публичные эндпоинты для главной v2 (бегущая строка, «Next deadline», «Latest results», факты hero, топ-3, «Live tournaments» — GGG-162). Правила игры не меняются — только чтение уже существующих данных.

**Общие правила раздела:**
- **Без сессии.** Сессия не требуется и не проверяется: гость, игрок, забаненный и админ получают одинаковый ответ (нет 401/403). Ответ не зависит от пользователя — поэтому его можно кешировать.
- **Без PII.** Не отдаются `email`, `walletAddress`, `lastIp`, `deviceHash`, `name`, `image`, а также `User.id` и `Entry.id` (игрок на главной — только `publicName`). Оговорка: `publicName` без ника — `Player-<первые 6 символов User.id>` (общее правило выше), т.е. **частичный** id; полный `User.id` не отдаётся, по префиксу ни один эндпоинт объект не находит. Нет `provider`, `externalId`, `overriddenBy`/`overriddenAt`, снимка `provider*`, `needsAdminDecision`.
- **Турниры `DRAFT` не видны нигде** (ни их раунды, ни матчи, ни призы). «Активный турнир» — `OPEN` или `RUNNING` (как Dashboard).
- **Время** — только `Clock.now()` (на staging/preview — время симулятора). Каждый ответ — через общий хендлер `api()`, т.е. с заголовком `X-Server-Now`.
- **Query** валидируется Zod (схемы ниже, `.strict()`): неизвестный параметр или `limit` вне диапазона — 400 `VALIDATION_ERROR`. Других ошибок контракта у раздела нет; пустые данные — 200 с пустым списком / `null` (пустые состояния — у фронта). Непредвиденная ошибка — 500 `INTERNAL_ERROR`.
- **Кеширование — на сервере, не в HTTP.** Тело ответа кешируется в памяти процесса web (ключ: путь + нормализованный query), TTL — константы `PUBLIC_CACHE_TTL_SECONDS` в `packages/shared` (`matchesUpcoming: 15`, `matchesResults: 60`, `nextDeadline: 15`, `stats: 60`, `leaderboardTop: 30`, `tournamentsRunning: 15`). HTTP-заголовок — `Cache-Control: no-store`: `X-Server-Now` всегда свежий (CDN/браузер не должны отдавать старое время — от него считается отсчёт до `lockAt`). Route Handlers — `dynamic = 'force-dynamic'` (кеш `fetch`/Data Cache Next.js не используется: он не знает про `Clock`).
  - Срок жизни записи меряется **реальным** временем, но запись также считается устаревшей, если `Clock.now()` ушло от момента её расчёта больше чем на TTL в любую сторону (сдвиг часов симулятора сразу даёт пересчёт).
  - `next-deadline`: запись из кеша, у которой `round.lockAt <= Clock.now()`, не отдаётся — ответ пересчитывается (отсчёт не показывает закрытый раунд).
  - `tournaments/running`: то же — запись, в которой у любого элемента `nextLockAt <= Clock.now()`, не отдаётся, ответ пересчитывается.
  - При `APP_ENV=staging|preview` эндпоинты симулятора, меняющие данные (`seed`, `clock`, `clock/reset`, `matches/:id/result`, `rounds/:roundId/settle`, `provider/*`), очищают этот кеш. Админ-мутации кеш не чистят: в production данные главной отстают не больше чем на TTL.
- **Поле матча `league`** — отображаемое название: `Competition.name`, если матч привязан к соревнованию, иначе строка `Match.league`. Логотипы команд — `homeLogoUrl` / `awayLogoUrl` матча (могут быть `null` — фронт рисует заглушку); логотип лиги — `competition.logoUrl`.

**Элемент матча `publicHomeMatchSchema`** (общий для бегущей строки, «Next deadline» и результатов):
```json
{
  "id": "...", "sport": "FOOTBALL" | "BASKETBALL", "status": "SCHEDULED" | "LIVE" | "FINISHED",
  "startsAt": "ISO", "league": "Premier League",
  "competition": { "id": "...", "name": "...", "type": "LEAGUE" | "CUP", "country": "England" | null, "logoUrl": "..." | null } | null,
  "stage": "Regular Season - 15" | null, "venue": "..." | null,
  "home": "...", "away": "...", "homeLogoUrl": "..." | null, "awayLogoUrl": "..." | null,
  "homeScore": 2 | null, "awayScore": 1 | null, "winner": "HOME" | "DRAW" | "AWAY" | null,
  "tournament": { "id": "...", "slug": "...", "name": "..." },
  "round": { "id": "...", "index": 2, "lockAt": "ISO" }
}
```
Все схемы ответов раздела, включая вложенные объекты (`tournament`, `round`, `competition`, обёртки `{ items }` / `{ item }`), — `.strict()`: лишнее поле в теле — ошибка схемы (так QA ловит утечку служебных полей и PII).

`CANCELLED`-матчи в разделе не отдаются. Счёт: у `SCHEDULED` — всегда `null`; у `LIVE` — текущий счёт из `Match.homeScore`/`awayScore`, если синк его записал, иначе `null`; у `FINISHED` — итоговый (может быть `null` у ручного результата без счёта). `winner` — только у `FINISHED`, иначе `null`.

| Метод | Путь | Ответ |
|---|---|---|
| GET | `/api/public/matches/upcoming` | **Бегущая строка LIVE/NEXT.** Query `publicUpcomingQuerySchema`: `limit?` 1–30 (по умолчанию 12). `{ "items": publicHomeMatch[] }` |
| GET | `/api/public/matches/results` | **Последние результаты.** Query `publicResultsQuerySchema`: `limit?` 1–24 (по умолчанию 6). `{ "items": (publicHomeMatch & { playersCount, eliminatedCount })[] }` |
| GET | `/api/public/next-deadline` | **Ближайший дедлайн.** Без query. `{ "item": { tournament, round, matches } \| null }` |
| GET | `/api/public/stats` | **Факты главной.** Без query. `{ players, alivePlayers, activeTournaments, prizePool, prizesPaid, asset, featuredTournamentId }` |
| GET | `/api/public/leaderboard/top` | **Топ-3 витринного турнира.** Без query. `{ "tournament": {...} \| null, "items": [...] }` |
| GET | `/api/public/tournaments/running` | **Live tournaments** (GGG-162). Query `publicRunningTournamentsQuerySchema`: `limit?` 1–12 (по умолчанию 6). `{ "items": publicRunningTournament[] }` |

Пагинации (`cursor`) у раздела нет — только `limit`.

**`GET /api/public/matches/upcoming`** — матчи, входящие в раунды активных турниров (`Tournament.status ∈ {OPEN, RUNNING}`), со `status = LIVE` или `status = SCHEDULED` и `startsAt >= now`. Матчи без раунда и матчи турниров `DRAFT`/`FINISHED` не попадают. Порядок: сначала все `LIVE` (`startsAt` ↑, `id` ↑), затем `SCHEDULED` (`startsAt` ↑, `id` ↑); обрезка до `limit`. `SCHEDULED` с `startsAt < now` (начался, но синк ещё не дал `LIVE`) не показывается.

**`GET /api/public/matches/results`** — матчи `status = FINISHED`, входящие в раунд `LOCKED` или `SETTLED` турнира `OPEN`/`RUNNING`/`FINISHED`. Порядок `startsAt` ↓, `id` ↓; обрезка до `limit`. Дополнительные поля элемента:
- `playersCount` — число прогнозов на этот матч от участий турнира его раунда (учитываемые прогнозы, как `predictions.total` карточки матча, §6). Прогнозы, оставшиеся после исключения матча из раунда, не считаются.
- `eliminatedCount` — `null`, пока раунд матча не `SETTLED` (выбывание ещё не рассчитано). Для `SETTLED`-раунда — число участий турнира со `status = ELIMINATED`, `eliminationReason = ROUND`, `eliminatedInRound = Round.index`, у которых на этот матч **нет прогноза или `pick ≠ winner`** («выбыли на этом матче»). Следствия, которые фронт и QA учитывают:
  - участие, ошибившееся в двух матчах раунда, считается в каждом из них (сумма по матчам раунда может быть больше числа выбывших в раунде);
  - выбывшие по бану (`BAN`) не считаются; кандидаты, проигравшие тайбрейк (§8), не считаются, если на этот матч угадали;
  - если ошиблись все живые и они стали `WINNER` по правилу `A = 0` (§8), `eliminatedCount = 0` — они не выбыли;
  - значение считается при каждом запросе (с учётом кеша), поэтому override `SETTLED`-раунда с «воскрешением» (§6) отражается автоматически.

**`GET /api/public/next-deadline`** — раунд `status = PENDING` с `lockAt > now` турнира `OPEN`/`RUNNING`, с минимальным `lockAt` (затем `Round.id` ↑). Нет такого — `{ "item": null }`. Ответ:
```json
{ "item": {
  "tournament": { "id", "slug", "name", "sport", "status": "OPEN" | "RUNNING", "prizePool": "100.00", "asset": "USDT", "aliveCount": 2, "totalCount": 2 },
  "round": { "id", "index", "lockAt": "ISO", "postponedAt": "ISO" | null },
  "matches": publicHomeMatch[]
} | null }
```
`matches` — не отменённые матчи раунда, `startsAt` ↑, `id` ↑ (0–5 шт.); **главный матч блока — `matches[0]`**. `aliveCount`/`totalCount` — как в `GET /api/tournaments`. Отсчёт фронт считает до `round.lockAt` по серверному времени (`X-Server-Now`, «Общие правила»); при `lockAt <= now` — перезапросить. Кнопка «Сделать прогноз» ведёт на экран турнира `tournament.slug`/`id` (вход/вступление — существующие правила §1–2).

**`GET /api/public/stats`**:
| Поле | Определение |
|---|---|
| `players` | Число `User` с `role = PLAYER` и `isBanned = false` |
| `alivePlayers` | Число участий `ALIVE` в турнирах `OPEN`/`RUNNING` (у игрока не больше одного такого участия, SPEC §9 п.6) |
| `activeTournaments` | Число турниров `OPEN`/`RUNNING` |
| `prizePool` | Сумма `prizePool` турниров `OPEN`/`RUNNING`, строка денег `"250.00"` (`"0.00"`, если нет) |
| `prizesPaid` | Сумма `amount` выплат `PAID` за всё время, строка денег |
| `asset` | `"USDT"` из конфига `packages/shared` (как везде рядом с суммами) |
| `featuredTournamentId` | Id **витринного турнира** (ниже) или `null` |

**Витринный турнир** (один для `stats.featuredTournamentId` и `leaderboard/top`): (1) турнир из `next-deadline`; иначе (2) турнир `RUNNING` с наибольшим `aliveCount` (затем `startAt` ↓, `id` ↑); иначе (3) последний `FINISHED` (`endAt` ↓, `id` ↑); иначе `null`. `OPEN` без `PENDING`-раунда в будущем витринным не бывает.

**`GET /api/public/leaderboard/top`** — первые 3 позиции лидерборда витринного турнира, тем же расчётом и порядком, что `GET /api/tournaments/:id/leaderboard` (§4; сервис переиспользуется). Существующий лидерборд §4 для главной не подходит: он требует сессию (гость получает 401) и отдаёт `userId`. Ответ:
```json
{ "tournament": { "id", "slug", "name", "status", "aliveCount", "totalCount" } | null,
  "items": [{ "position": 1, "publicName": "SeedAlpha", "roundsPassed": 1, "correctPicks": 2, "exactSkillScores": 0, "status": "ALIVE" | "ELIMINATED" | "WINNER" }] }
```
Порядок и `position` — как в §4, включая тайбрейк при равных метриках (`Entry.createdAt` ↑, `Entry.id` ↑; равные по трём метрикам делят `position`). Топ-3 — первые 3 **строки** этого порядка (не «позиции ≤ 3»): при общей `position` у 4-го игрока он не попадает.
`items` — 0–3 элемента; витринного турнира нет — `{ "tournament": null, "items": [] }`. Аватаров нет (в схеме их нет; `User.image` публично не отдаётся).

**`GET /api/public/tournaments/running`** (GGG-162) — блок «Live tournaments»: турниры **только** `status = RUNNING` (`DRAFT`, `OPEN`, `FINISHED` не попадают; `OPEN` — в «Next deadline» и в списке игрока `GET /api/tournaments`). Существующий `GET /api/tournaments` (§2, требует сессию) не меняется. Ответ:
```json
{ "items": [{
  "id": "...", "slug": "...", "name": "...", "sport": "FOOTBALL" | "BASKETBALL",
  "status": "RUNNING", "startAt": "ISO",
  "prizePool": "50.00", "asset": "USDT",
  "aliveCount": 2, "totalCount": 2,
  "nextLockAt": "ISO" | null
}] }
```
- `startAt` — `Tournament.startAt` (имя поля как в §2 и в схеме БД; «startsAt» из макета GGG-147 — это оно). `endAt` не отдаётся.
- `aliveCount` / `totalCount` — как в `GET /api/tournaments` (участия `ALIVE` / все участия турнира).
- `nextLockAt` — минимальный `Round.lockAt` среди раундов турнира со `status = PENDING` и `lockAt > Clock.now()`; нет такого (раунд закрыт и ждёт расчёта, `needsAdminDecision`, следующий раунд ещё не создан) — `null`. Фронт показывает отсчёт до `nextLockAt` по `X-Server-Now`; при `null` — без отсчёта.
- Порядок: `nextLockAt` ↑ (с `null` — в конце), затем `startAt` ↓, затем `id` ↑; обрезка до `limit`. Пагинации нет.
- Пустое состояние: нет `RUNNING`-турниров — 200 `{ "items": [] }` (блок у фронта — пустое состояние, не ошибка).
- Без сессии, без PII, кеш и ошибки — общие правила раздела (TTL `tournamentsRunning`). Нет раундов, матчей, участников, `prizePerWinner`, `winners`.

**Ожидаемые значения сразу после `seed` (§7, `now = 2027-03-10T12:00:00Z`)** — для BE-45 и BE-48:
- `upcoming`: `r2m1`, `r2m2` (`now+3h`, при равном `startsAt` — `id` ↑), `basket1` (`now+5h`), матч `tOpenR1` (`now+1d+6h`) — 4 элемента, все `SCHEDULED`, счёт `null`. `liveToday`, `pendingToday`, `fake1` (без раунда) и `cancelledToday` не попадают. `league = "Seed League"`, `competition = null`.
- `results`: `r1m2`, затем `r1m1` (оба `now−18h` — при равном `startsAt` порядок `id` ↓; id seed детерминированы: `seed-matches-r1m2` > `seed-matches-r1m1`; у обоих `playersCount = 2`, `eliminatedCount = 0`), затем матч `tFinR1` (`now−5d`, `HOME 1-0`; `playersCount = 2`, `eliminatedCount = 0` — `p7`/`p8` ошиблись, но они `WINNER`).
- `next-deadline`: турнир `tRunning` (`aliveCount = 2`, `prizePool = "50.00"`), раунд `tRunR2` (`index = 2`, `lockAt = now+2h`), `matches` = `r2m1`, `r2m2`.
- `stats`: `players = 8`, `alivePlayers = 2`, `activeTournaments = 3`, `prizePool = "250.00"` (`tOpen` 100.00 + `tOpenBasket` 100.00 + `tRunning` 50.00), `prizesPaid = "0.00"`, `featuredTournamentId` = `tRunning`.
- `leaderboard/top`: турнир `tRunning`, 2 элемента: `SeedAlpha`, затем `Player-…` у `p2` — оба `position = 1` (равны по трём метрикам), `ALIVE`, `roundsPassed = 1`, `correctPicks = 2`, `exactSkillScores = 0`; порядок строк — тайбрейк §4 (`Entry.createdAt` у обоих `now−1d` → `Entry.id` ↑: `seed-entries-p1-tRunning` < `seed-entries-p2-tRunning`).
- `tournaments/running`: 1 элемент — `tRunning` (`status = RUNNING`, `startAt = now−2d`, `prizePool = "50.00"`, `asset = "USDT"`, `aliveCount = 2`, `totalCount = 2`, `nextLockAt = now+2h` — `lockAt` `tRunR2`). `tDraft`, `tOpen`, `tOpenBasket`, `tFinished` не попадают.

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
- **Исключение (GGG-117): `POST /api/admin/competitions/:id/sync`** — запись `COMPETITION_SYNC` по тем же правилам, что `MATCH_IMPORT` выше (отдельная транзакция после применения фикстур; одна запись на вызов, только если `created + updated > 0`; `entityType = Competition`, `entityId` — id соревнования, `meta: { matchIds, created, updated }`). Служебные поля `lastSyncedAt` / `lastSyncError` журнал не пишут.
- **Исключение (GGG-117): `POST /api/admin/matches/bulk`** — не одна запись на вызов, а **одна запись на каждый изменённый матч** (обычный `action` одиночного действия: `MATCH_CANCEL` / `MATCH_RESCHEDULE` / `MATCH_RESYNC`), каждая — в транзакции своего матча, с общим `meta.bulkId` (генерирует сервер). Матчи без изменений и с ошибкой записи не дают.
- Синк и импорт провайдера (воркер, симулятор) админ-журнал не пишут; их изменения матчей пишутся в `MatchSyncLog` (§8). Снимок провайдера (`Match.provider*`) журналов не пишет.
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
| GET / POST | `/api/admin/tournaments/:id/rounds` | Раунды / создать слот (`index`, `lockAt`). `index` уже занят в турнире — 409 `ROUND_INDEX_TAKEN`; турнир `FINISHED` — 409 `ROUND_NOT_EDITABLE`. С GGG-117 `index` опционален (по умолчанию `max(index) + 1`, в пустом турнире `1`) и есть режим **конструктора** с `matchIds` (§6 «Match Center», «Конструктор раунда») | POST: `ROUND_CREATE` (`meta: { index, lockAt, matchIds? }`) |
| PATCH | `/api/admin/rounds/:roundId` | (а) `{ "lockAt" }` — изменить `lockAt`: только в статусе `PENDING` (иначе 409 `ROUND_NOT_EDITABLE`) и не позже самого раннего `startsAt` не отменённых матчей раунда (иначе 422 `LOCK_AFTER_KICKOFF`). (б) `{ "postpone": true, "lockAt": "ISO" }` — **перенос** (SPEC §9 п.3), правила ниже | `ROUND_UPDATE` / `ROUND_POSTPONE` |
| POST | `/api/admin/rounds/:roundId/matches/add` | GGG-117: добавить матчи в раунд, не перечисляя состав целиком — §6 «Match Center», «Добавить в раунд» | `ROUND_MATCHES_SET` |
| PUT | `/api/admin/rounds/:roundId/matches` | `{ "matchIds": [...] }` — состав матчей раунда, **1–5 матчей** (иначе 400 `VALIDATION_ERROR`); только в `PENDING` (иначе 409 `ROUND_NOT_EDITABLE`), в т.ч. после переноса. 409 `MATCH_IN_OTHER_ROUND`, если матч уже в другом раунде (переносить матч между раундами одним запросом нельзя). 422 `LOCK_AFTER_KICKOFF`, если у матча `startsAt < lockAt`; 422 `SPORT_MISMATCH`, если `Match.sport` ≠ `Tournament.sport`; 422 `MATCH_NOT_PREDICTABLE` для `CANCELLED`/`FINISHED` матча. Исключённый матч получает `roundId = null`; прогнозы на него остаются в БД, но не учитываются в расчёте и лидерборде | `ROUND_MATCHES_SET` |

**Перенос раунда** (`PATCH /api/admin/rounds/:roundId` с `postpone: true`, SPEC §9 п.3), проверки по порядку:
1. Турнир раунда `FINISHED` или раунд `SETTLED` — 409 `ROUND_NOT_EDITABLE`. Разрешено для `PENDING` и `LOCKED` (в т.ч. `needsAdminDecision = true`).
2. `lockAt` обязателен (иначе 400 `VALIDATION_ERROR`); `lockAt <= Clock.now()` — 422 `LOCK_IN_PAST`; `lockAt` позже самого раннего `startsAt` **не отменённых** матчей раунда — 422 `LOCK_AFTER_KICKOFF` (если все матчи отменены, верхней границы нет).
3. Успех: `lockAt` = новое значение, `status = PENDING`, `postponedAt = Clock.now()`, `needsAdminDecision = false`; прогнозы не удаляются и снова принимаются/меняются до нового `lockAt`. Аудит `ROUND_POSTPONE`, `meta: { fromStatus, oldLockAt, newLockAt }`.
4. Если при следующем закрытии приёма все матчи раунда по-прежнему `CANCELLED`, воркер снова ставит `needsAdminDecision = true`.

### Matches + Manual Form
Мастер-таблица, фильтры, карточка, очередь «Требует внимания», соревнования и массовые действия — подраздел «Match Center» ниже (GGG-117).

| Метод | Путь | Описание | Аудит |
|---|---|---|---|
| GET | `/api/admin/matches` | Мастер-таблица. Фильтры и поля элемента — «Match Center», «Список матчей» (прежние `date`, `sport`, `league`, `source`, `status`, `roundId`, `unassigned=true` сохраняются) | — |
| POST | `/api/admin/matches` | **Ручное создание** (fallback к провайдеру): `sport` (`FOOTBALL` \| `BASKETBALL`), `league`, `home`, `away`, `startsAt`, `homeLogoUrl?`, `awayLogoUrl?`; GGG-117: `competitionId?`, `season?`, `stage?`, `venue?` (строки до 120 символов). С `competitionId` поле `league` необязательно (по умолчанию `Competition.name`), соревнование должно существовать (иначе 404 `NOT_FOUND`) и совпадать по виду спорта (иначе 422 `SPORT_MISMATCH`); без `competitionId` `league` обязателен (400). `source = MANUAL`, `roundId = null` до включения в раунд | `MATCH_CREATE` |
| POST | `/api/admin/uploads/logo` | Загрузка логотипа (multipart): только `image/png`, `image/jpeg`, `image/webp`, до 1 МБ (SVG запрещён — XSS); иначе 400 `VALIDATION_ERROR`. Лимит размера действует **независимо от заголовка `Content-Length`** (в т.ч. при `Transfer-Encoding: chunked` или заниженном заголовке): тело больше 1 МБ + 64 КБ на multipart-обвязку отклоняется 400 без буферизации сверх лимита. Ответ `{ "url": "..." }` (локальное хранилище — путь `/api/uploads/logos/<name>`, см. ниже; S3 — `S3_PUBLIC_BASE_URL/...`) | нет (исключение, см. выше) |
| POST | `/api/admin/matches/import` | Импорт из `SportsProvider` (API-Sports; на staging/preview — fake-провайдер, §7) `{ "sport", "league"?, "from", "to" }` (`to < from` — 400 `VALIDATION_ERROR`); повторный импорт не создаёт дублей (`provider + externalId`, `provider` = `api-sports:football` / `api-sports:basketball`). Ответ `{ "created", "updated", "skippedOverridden", "skippedLocked", "matchIds" }`. Сбой провайдера — 502 `PROVIDER_ERROR`; провайдер не зарегистрирован (production без `API_SPORTS_KEY`) — 404 `NOT_FOUND`, как выключенная функция | `MATCH_IMPORT` (одна запись на вызов, `meta.matchIds`; отдельная транзакция — исключение, см. «Аудит») |
| PATCH | `/api/admin/matches/:id` | Правка полей матча (`sport`, `league`, `home`, `away`, `startsAt`, логотипы; GGG-117: `competitionId` (`null` — отвязать; правила как при создании), `season`, `stage`, `venue`); результат и статус — только через `cancel` / `override`. GGG-117: изменение `startsAt` подчиняется правилам «Перенести время» (п.2–6, «Match Center»), но пишет `MATCH_UPDATE` (не `MATCH_RESCHEDULE`) | `MATCH_UPDATE` |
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

### Match Center (GGG-117, SPEC §10)
Раздел 3 админки. Всё время — `Clock.now()`; «сутки» и «сегодня» — UTC (как Dashboard). Все query и тела — Zod-схемы в `packages/shared` (имена ниже — ориентир для Backend), типы ответов — оттуда же. Мутации пишут `AdminAuditLog` (колонка «Аудит»; `entityType = Competition` для соревнований — добавляется в `ENTITY_TYPES`). Запросы к провайдеру проходят через счётчик квоты (§8 «Квота»): при исчерпании — 429 `PROVIDER_QUOTA_EXHAUSTED`, данные матчей не меняются; провайдер не зарегистрирован (production без `API_SPORTS_KEY`) — 404 `NOT_FOUND`; сбой провайдера — 502 `PROVIDER_ERROR`.

#### Соревнования
Элемент `adminCompetitionSchema`: `id, provider, externalId, sport, type` (`LEAGUE` \| `CUP`), `name, country, logoUrl, currentSeason` (nullable), `isTracked, lastSyncedAt` (nullable), `lastSyncError` (`"PROVIDER_ERROR"` \| `"PROVIDER_QUOTA_EXHAUSTED"` \| `null`), `counts: { past, upcoming }` — матчи соревнования, кроме `CANCELLED`: `past` — `startsAt < now`, `upcoming` — `startsAt >= now`.

| Метод | Путь | Описание | Аудит |
|---|---|---|---|
| GET | `/api/admin/competitions` | Список соревнований из БД. Query: `sport?`, `type?`, `tracked?` (`true`\|`false`), `q?` (подстрока `name`/`country`, без учёта регистра, до 120), пагинация. Порядок: `isTracked` ↓, `sport`, `name`. Провайдера не вызывает | — |
| GET | `/api/admin/competitions/catalog` | **Каталог провайдера** (поиск). Query: `sport` (обязателен), `country?` (до 60), `name?` (3–60 символов), `type?`. Ответ `{ items: [{ provider, externalId, sport, type, name, country, logoUrl, currentSeason, competitionId, isTracked }], truncated }` — `competitionId`/`isTracked` из БД (`null`/`false`, если строки нет); не больше 200 элементов (`truncated = true`, если обрезано). В БД ничего не пишет. 1 запрос к провайдеру (квота: обычный приоритет) | — |
| POST | `/api/admin/competitions/track` | `{ "sport", "externalId" }` — «Отслеживать». Строки нет: сервер запрашивает соревнование у провайдера (1 запрос), неизвестный провайдеру id — 404 `NOT_FOUND`; создаёт `Competition` (`isTracked = true`, `currentSeason` — текущий сезон провайдера). Строка есть: `isTracked = true` без запроса к провайдеру. Уже `isTracked = true` — 200 без записи журнала. Ответ — `adminCompetitionSchema`. Матчи не импортирует (для этого — `sync`) | `COMPETITION_TRACK` (`meta: { created }`) |
| POST | `/api/admin/competitions/:id/untrack` | `isTracked = false`. Уже импортированные матчи не меняются и остаются привязанными. Повтор — 200 без записи. Набор по умолчанию (§8) «Не отслеживать» не перезаписывает | `COMPETITION_UNTRACK` |
| PATCH | `/api/admin/competitions/:id` | `{ "currentSeason": "2026" \| "2026-2027" }` (regex `^\d{4}(-\d{4})?$`) — сменить сезон автоподтягивания (напр. на стыке сезонов). Без изменений — 200 без записи | `COMPETITION_UPDATE` (`meta.changes`) |
| POST | `/api/admin/competitions/:id/sync` | **«Синхронизировать сейчас»** — работает и для не отслеживаемого соревнования. Если `currentSeason = null` — сначала запрашивает текущий сезон у провайдера и сохраняет; не сообщён — 422 `COMPETITION_SEASON_UNKNOWN`. Импорт матчей соревнования за `currentSeason` в окне **`[now − 7 д, now + 30 д]`** тем же кодом, что воркер (§8, триггер `COMPETITION_SYNC`; при известном сезоне — ровно 1 запрос). Все фикстуры запрашиваются до любой записи в БД. Ответ `{ created, updated, skippedOverridden, skippedLocked, matchIds, competition }`. Успех: `lastSyncedAt = now`, `lastSyncError = null`. 502 / 429: матчи не меняются, `lastSyncError` = код ошибки (служебное поле, без журнала) | `COMPETITION_SYNC` (исключение — отдельная транзакция после импорта, см. «Аудит») |
| GET | `/api/admin/provider/usage` | Расход квоты. Query: `days?` 1–7 (по умолчанию 1 — только сегодня). Ответ `{ items: [{ provider, day: "YYYY-MM-DD", requests, budget, reserve, remainingReported, exhausted, reserveOnly }] }` — по каждому имени провайдера активной реализации (`api-sports:football`, `api-sports:basketball` или `fake`) и дню, новые сверху; дня без запросов — `requests = 0`. `exhausted` — `requests >= budget` или `remainingReported = 0`; `reserveOnly` — `requests >= budget − reserve` (обычные операции уже отклоняются, работает только синк живых матчей). Провайдер не зарегистрирован — 404 `NOT_FOUND` | — |

#### Список матчей
`GET /api/admin/matches` — query `adminMatchesQuerySchema` (все параметры опциональны и комбинируются через И):

| Параметр | Значение |
|---|---|
| `sport` | `FOOTBALL` \| `BASKETBALL` |
| `competitionId` | id соревнования; `none` — матчи без соревнования |
| `stage` | точное совпадение `Match.stage` (до 120) |
| `team` | подстрока `home` или `away`, без учёта регистра (до 120) |
| `q` | поиск: подстрока `home`, `away`, `league`, `stage` или `Competition.name`, без учёта регистра (до 120) |
| `status` | `SCHEDULED` \| `LIVE` \| `FINISHED` \| `CANCELLED` |
| `period` | `past` — `startsAt` раньше начала текущих UTC-суток; `today` — в текущих UTC-сутках; `future` — с начала следующих UTC-суток |
| `date` | `YYYY-MM-DD` — одни UTC-сутки (вид по дням); вместе с `period` — 400 `VALIDATION_ERROR` |
| `assignment` | `inRound` — `roundId != null`; `free` — `roundId = null` (прежние `unassigned=true` ≡ `free`, `roundId=<id>` — конкретный раунд) |
| `attention` | `true` — только матчи хотя бы с одной причиной очереди «Требует внимания» (ниже) |
| `league`, `source` | как раньше (подстрока лиги; `API` \| `MANUAL`) |
| `sort` | `asc` \| `desc` по `startsAt` (затем `id`). По умолчанию `asc` для `period=today\|future` и `attention=true`, иначе `desc`. **Совместимо:** для прежних запросов (без `period`/`attention`/`sort`) порядок не меняется — как и до GGG-117, `startsAt` ↓, затем `id` ↓ |
| `limit`, `cursor` | пагинация (общие правила) |

Элемент списка (`adminMatchSchema`, расширен совместимо): прежние поля + `originalStartsAt` (nullable), `competition: { id, name, type, logoUrl } | null`, `season`, `stage`, `venue` (nullable), `round: { id, index, status, needsAdminDecision, tournamentId, tournamentName, tournamentStatus } | null`, `predictionsCount` (учитываемые прогнозы, см. карточку), `attentionReasons: AttentionReason[]` (пустой массив — всё в порядке).

`GET /api/admin/matches/days` — **вид по дням**. Query: `from`, `to` (`YYYY-MM-DD`, `to >= from`, не больше 62 дней, иначе 400) + те же фильтры, кроме `date`, `period`, `sort`, пагинации. Ответ `{ items: [{ date, total, byStatus: { SCHEDULED, LIVE, FINISHED, CANCELLED }, inRound, attention }] }` — только дни, где есть матчи, по возрастанию даты. Матчи дня — `GET /api/admin/matches?date=...`.

#### Очередь «Требует внимания»
Причины (`AttentionReason`, Zod enum в `packages/shared`) вычисляются при каждом запросе по `Clock.now()`; отдельного состояния и «скрытия» нет — пункт уходит из очереди, когда условие перестало выполняться.

| Причина | Условие |
|---|---|
| `RESULT_OVERDUE` | Начался и нет результата: `status ∈ {SCHEDULED, LIVE}` и `startsAt <= now − ATTENTION_RESULT_OVERDUE_MINUTES` (конфиг `packages/shared`, `180`) |
| `PROVIDER_POSTPONED` | `providerStatus ∈ {POSTPONED, SUSPENDED}` и `status ∉ {FINISHED, CANCELLED}` |
| `PROVIDER_MISMATCH` | Расхождение с провайдером: снимок провайдера финальный и не совпадает с матчем — (а) `providerStatus = FINISHED` с `providerWinner`, а у матча `status ≠ FINISHED`, или `winner ≠ providerWinner`, или счёт отличается (сравнивается, если оба счёта известны); (б) снимок по маппингу §8 даёт `CANCELLED` (`CANCELLED`, `ABANDONED`, `AWARDED` без результата), а `status ≠ CANCELLED`. На практике — матчи с override, `SETTLED`-раундов или отменённые синком (остальные синк выравнивает сам) |
| `CANCELLED_IN_ACTIVE_ROUND` | `status = CANCELLED`, раунд матча `PENDING`/`LOCKED`, турнир `OPEN`/`RUNNING` |
| `ROUND_NEEDS_DECISION` | Раунд матча `PENDING`/`LOCKED` с `needsAdminDecision = true` |

| Метод | Путь | Описание |
|---|---|---|
| GET | `/api/admin/matches?attention=true` | Очередь: матчи хотя бы с одной причиной, `startsAt` ↑, причины — в `attentionReasons` |
| GET | `/api/admin/matches/attention/summary` | `{ total, byReason: { RESULT_OVERDUE, PROVIDER_POSTPONED, PROVIDER_MISMATCH, CANCELLED_IN_ACTIVE_ROUND, ROUND_NEEDS_DECISION } }` — счётчики по всей очереди (матч с двумя причинами считается в `total` один раз) |

#### Карточка матча
`GET /api/admin/matches/:id` → `adminMatchCardSchema` (нет матча — 404):
- `match` — элемент списка (выше): время и `originalStartsAt` (исходное время, показывается, если отличается от `startsAt`), статус, счёт, исход `winner` (1/X/2), `source`, `provider`, `externalId`, `overriddenBy`/`overriddenAt`, соревнование, сезон, стадия, место, причины очереди.
- `providerSnapshot: { status, startsAt, winner, homeScore, awayScore, syncedAt } | null` — последний снимок провайдера (`Match.provider*`); `null` — синк ещё не видел матч (в т.ч. `MANUAL`).
- `usage: { round: { id, index, status, lockAt, needsAdminDecision } | null, tournament: { id, name, status, sport } | null }` — где используется матч (матч входит максимум в один раунд).
- `predictions: { total, HOME, DRAW, AWAY, withSkillScore, excluded }` — распределение **учитываемых** прогнозов: на этот матч от участий турнира его текущего раунда (`total` — их число; без раунда — все нули). `excluded` — прочие прогнозы на матч (остались после исключения матча из раунда, SPEC §9 п.3). Без идентификаторов и имён игроков.
- `history` — новые сверху, не больше 100 записей, объединение двух источников:
  - `{ source: "ADMIN", at, action, actor: { id, email }, meta }` — `AdminAuditLog` с `entityType = Match` и `entityId = id`;
  - `{ source: "SYNC", at, kind: "CREATED" | "UPDATED", trigger, changes }` — `MatchSyncLog` матча (§8).

#### Действия с матчем
| Метод | Путь | Описание | Аудит |
|---|---|---|---|
| POST | `/api/admin/matches/:id/reschedule` | **Перенести время** `{ "startsAt": "ISO" }`, правила ниже | `MATCH_RESCHEDULE` (`meta: { oldStartsAt, newStartsAt, overridden, bulkId? }`) |
| POST | `/api/admin/matches/:id/resync` | **Resync с провайдера** `{ "releaseOverride"?: boolean }` (по умолчанию `false`), правила ниже | `MATCH_RESYNC` (`meta: { releasedOverride, changes, bulkId? }`) |
| POST | `/api/admin/matches/:id/cancel`, `/override` | Без изменений (выше, «Matches + Manual Form») | `MATCH_CANCEL` / `MATCH_OVERRIDE` |
| POST | `/api/admin/matches/bulk` | **Массовые действия**, правила ниже | на каждый изменённый матч (исключение, см. «Аудит») |
| POST | `/api/admin/rounds/:roundId/matches/add` | **Добавить в раунд**, правила ниже | `ROUND_MATCHES_SET` (`meta: { before, after }`) |

**Перенести время** (`reschedule`), проверки по порядку:
1. Нет матча — 404 `NOT_FOUND`.
2. `status ≠ SCHEDULED` — 409 `MATCH_NOT_RESCHEDULABLE`.
3. Раунд матча `SETTLED` или турнир раунда `FINISHED` — 409 `ROUND_NOT_EDITABLE`.
4. Матч в раунде `PENDING`/`LOCKED` и новый `startsAt < Round.lockAt` — 422 `LOCK_AFTER_KICKOFF` (сначала перенести раунд, SPEC §9 п.3). `startsAt` в прошлом допустим (исправление фактического времени).
5. Новый `startsAt` равен текущему — 200 без изменений и без записи.
6. Успех (одна транзакция): `originalStartsAt = старый startsAt`, если он был `null` (исходное время фиксируется один раз); `startsAt` = новое; для `source = API` — `overriddenBy = админ`, `overriddenAt = now` (ручное решение, синк дальше матч не меняет; `meta.overridden = true`). Ответ — элемент списка.

**Resync с провайдера** (`resync`), проверки по порядку:
1. Нет матча — 404 `NOT_FOUND`. `provider`/`externalId` = `null` или `provider` не принадлежит активной реализации — 422 `MATCH_NOT_FROM_PROVIDER`. Провайдер не зарегистрирован — 404; квота — 429; сбой — 502 (ничего не изменено).
2. `releaseOverride = true` при `overriddenAt != null`: раунд `SETTLED` или турнир `FINISHED` — 409 `ROUND_NOT_EDITABLE`. Иначе в одной транзакции `overriddenBy = overriddenAt = null`, и снимок применяется по правилам синка (§8), **включая** `CANCELLED`-матч (явное решение админа вернуть матч провайдеру; блокировка «отменён синком» для этого вызова не действует).
3. Снимок применяется тем же кодом синка (§8, триггер `MATCH_RESYNC`, 1 запрос): `overriddenAt != null` без `releaseOverride` → `skippedOverridden` (обновляется только снимок `provider*`); матч `SETTLED`-раунда или отменённый синком → `skippedLocked`; иначе `updated` / `unchanged`. Провайдер не вернул матч → `missing`, ничего не меняется.
4. Ответ `{ outcome: "updated" | "unchanged" | "skippedOverridden" | "skippedLocked" | "missing", releasedOverride, match }`. Запись `MATCH_RESYNC` — в той же транзакции, только если изменились поля матча или снят override (`meta.changes` — `{ поле: { from, to } }`); изменение одного снимка `provider*` записи не даёт.

**Массовые действия** (`POST /api/admin/matches/bulk`), тело `adminMatchBulkSchema`:
```json
{ "action": "cancel" | "reschedule" | "resync", "matchIds": ["..."], "startsAt"?: "ISO", "shiftMinutes"?: int, "releaseOverride"?: boolean }
```
- `matchIds` — 1–50 уникальных (`BULK_MAX_MATCHES` в `packages/shared`). `reschedule` требует ровно одно из `startsAt` (всем одно время) или `shiftMinutes` (сдвиг каждого матча, целое ≠ 0, `|shiftMinutes| ≤ 86400`); `startsAt`/`shiftMinutes` при другом `action`, `releaseOverride` не при `resync` — 400 `VALIDATION_ERROR` (весь запрос отклонён, ничего не меняется).
- Override результата — только поштучно (`/override`): у разных матчей разный исход.
- Каждый матч обрабатывается **независимо**, своей транзакцией, в порядке `matchIds`, по правилам одиночного действия (`cancel` — включая «Override в `SETTLED`-раунде»; `reschedule`, `resync` — выше). Частичный успех допустим. `resync` запрашивает провайдера пакетами (`fetchByExternalIds`); исчерпание квоты посреди — оставшиеся матчи получают `PROVIDER_QUOTA_EXHAUSTED`.
- Ответ 200 `{ bulkId, results: [{ matchId, ok: true, outcome: "changed" | "unchanged" | <outcome resync> } | { matchId, ok: false, error: { code, message } }] }` — элемент на каждый `matchId` в исходном порядке; неизвестный id — `ok: false`, `NOT_FOUND`.
- Аудит: одна запись на каждый изменённый матч с `meta.bulkId` (исключение, см. «Аудит»).

**Добавить в раунд** (`POST /api/admin/rounds/:roundId/matches/add`), тело `{ "matchIds": [...] }` (1–5 уникальных, иначе 400): новый состав = текущий состав ∪ `matchIds` (матчи, уже входящие в этот раунд, игнорируются). Проверки по порядку: раунда нет — 404 `NOT_FOUND`; больше 5 матчей в новом составе — 422 `ROUND_MATCH_LIMIT` (до проверок отдельных матчей); дальше — **те же проверки и порядок, что у `PUT /api/admin/rounds/:roundId/matches`** (`ROUND_NOT_EDITABLE`, `MATCH_IN_OTHER_ROUND`, `LOCK_AFTER_KICKOFF`, `SPORT_MISMATCH`, `MATCH_NOT_PREDICTABLE`). Атомарно: ошибка по любому матчу — состав не меняется. Состав не изменился — 200 без записи. Ответ — `adminRoundSchema`.

#### Конструктор раунда
`POST /api/admin/tournaments/:id/rounds` с `matchIds` (тело `adminRoundCreateSchema`: `{ "index"?: int ≥ 1, "lockAt"?: "ISO", "matchIds"?: [1–5 уникальных] }`):
- Без `matchIds` — прежнее поведение (`lockAt` обязателен, иначе 400); `index` по умолчанию `max(index) + 1`.
- С `matchIds` — одна транзакция «создать раунд + задать состав»: `lockAt` по умолчанию = самый ранний `startsAt` выбранных матчей; `lockAt <= Clock.now()` (заданный или вычисленный) — 422 `LOCK_IN_PAST`; дальше проверки создания раунда (`ROUND_NOT_EDITABLE` для `FINISHED`-турнира, `ROUND_INDEX_TAKEN`) и состава как у `PUT .../matches` (`MATCH_IN_OTHER_ROUND`, `LOCK_AFTER_KICKOFF`, `SPORT_MISMATCH`, `MATCH_NOT_PREDICTABLE`). Любая ошибка — раунд не создан. Одна запись `ROUND_CREATE` с `meta: { index, lockAt, matchIds }`. Ответ — `adminRoundSchema`.

### Мастер турнира и прогресс раундов (GGG-164, SPEC §11.4–11.5)
Мастер — экран админки на существующих эндпоинтах: создание/правка черновика (`POST`/`PATCH /api/admin/tournaments[/:id]`), список Match Center (`GET /api/admin/matches` с фильтрами §6 «Match Center»: `sport` турнира, без раунда, будущие, не отменённые), конструктор раунда и «Добавить в раунд», `PATCH`/`PUT` раунда, удаление черновика (`DELETE /api/admin/tournaments/:id`). Новые эндпоинты — только ниже. Схемы — `packages/shared/src/schemas/live.ts`. Все — только `role = ADMIN` (иначе 401/403), время — `Clock.now()`.

| Метод | Путь | Описание | Аудит |
|---|---|---|---|
| GET | `/api/admin/tournaments/:id/readiness` | Проверка готовности к публикации (`tournamentReadinessResponseSchema`), правила ниже. Для не-`DRAFT` — те же списки, `ready = false` | — |
| POST | `/api/admin/tournaments/:id/publish` | Проверяемая публикация `DRAFT → OPEN`, тело `{}` или пустое (`adminTournamentPublishBodySchema`). Статус не `DRAFT` — 409 `INVALID_STATUS_TRANSITION`; есть блокеры — 409 `TOURNAMENT_NOT_READY` (`details.blockers`), ничего не меняется. Успех — 200: турнир (как `GET /api/admin/tournaments/:id`) + `warnings` (как в readiness) | `TOURNAMENT_STATUS` (`meta: { from: "DRAFT", to: "OPEN", via: "publish" }`) |
| DELETE | `/api/admin/rounds/:roundId` | Удаление раунда **только** у турнира `DRAFT` (иначе 409 `ROUND_NOT_EDITABLE`). В одной транзакции: матчи раунда → `roundId = null`, прогнозы раунда (в `DRAFT` их быть не может) не трогаются, раунд удаляется, раунды с большим `index` сдвигаются на −1 (без пропусков) **по одному, в порядке `index` ↑** (уникальность `(tournamentId, index)` не deferrable — общий `UPDATE … SET index = index − 1` может дать конфликт; конфликт — не 500). 200 — `adminRoundDeleteResponseSchema` (оставшиеся раунды, `index` ↑) | `ROUND_DELETE` (`meta: { index, lockAt, matchIds, reindexed: [{ roundId, from, to }] }`) |
| GET | `/api/admin/tournaments/:id/progress` | Сводка прогресса и расчёта (`adminTournamentProgressResponseSchema`), правила ниже. Любой статус, в т.ч. `DRAFT` | — |

**Готовность** (функция в `packages/shared`/`engine`, unit-тесты; порядок: блокеры турнира, затем по `index` ↑ и `startsAt` ↑; у каждого элемента `roundId`/`matchId` или `null`):

| Код | Тип | Условие |
|---|---|---|
| `NO_ROUNDS` | блокер | В турнире нет раундов |
| `ROUND_NO_MATCHES` | блокер | В раунде нет матчей |
| `ROUND_LOCK_IN_PAST` | блокер | `lockAt <= now` |
| `ROUND_LOCK_AFTER_KICKOFF` | блокер | `lockAt` позже `startsAt` не отменённого матча раунда (`matchId`) |
| `ROUND_MATCH_NOT_PREDICTABLE` | блокер | Матч раунда `CANCELLED`, `LIVE`, `FINISHED` или `startsAt <= now` (`matchId`) |
| `ROUND_SPORT_MISMATCH` | блокер | `Match.sport ≠ Tournament.sport` (после смены `sport` черновика) (`matchId`) |
| `ROUND_ON_HOLD` | блокер | `needsAdminDecision = true` |
| `PRIZE_POOL_ZERO` | предупреждение | `prizePool = 0` |
| `END_BEFORE_LAST_MATCH` | предупреждение | `endAt` раньше `startsAt` самого позднего не отменённого матча турнира (`matchId`) |
| `ROUND_ORDER` | предупреждение | `lockAt` раунда не больше `lockAt` раунда с меньшим `index` (`roundId` — раунд с большим `index`) |
| `FIRST_LOCK_SOON` | предупреждение | `min(lockAt) − now < 60 мин` (`READINESS_FIRST_LOCK_MIN_MINUTES`), но `> 0` |

`POST .../publish` вычисляет блокеры заново в той же транзакции, что и смена статуса (строки турнира и его раундов блокируются `SELECT … FOR UPDATE`), — гонка с правкой раунда не публикует неготовый турнир. `POST .../status` с `OPEN` сохраняется для совместимости (проверку готовности не делает); мастер и админка для публикации используют только `publish`.

**Прогресс** (`GET .../progress`):
- `tournament`: как в админ-списке + `prizePerWinner`, `aliveCount`, `totalCount`, `currentRoundId` (§2), `canFinish` — `status = RUNNING` и нет раунда `LOCKED` с `needsAdminDecision = false` (то же условие, что ручной `RUNNING → FINISHED`, §6 «Tournaments & Rounds»).
- `rounds[]` (`index` ↑): `phase`, `holdReason` (§2.1), `needsAdminDecision`, матчи (`startsAt` ↑, `id` ↑) с `status`, счётом, `source`, `overriddenAt`, `providerSyncedAt`, `attentionReasons` (те же правила, что очередь «Требует внимания», §6 «Match Center») и `predictions { total, HOME, DRAW, AWAY }` (учитываемые прогнозы, как карточка матча; распределение админу видно всегда).
- `counts`: `inPlay` (§2.1); `picksComplete` — из `inPlay` участия с прогнозом на каждый не отменённый матч раунда; `picksMissing = inPlay − picksComplete` (до `lockAt` — кто выбудет за пропуск, после расчёта — сколько выбыли за пропуск, включая забаненных без прогноза); `survived`/`eliminated`/`banned` — как `survivedCount`/`eliminatedCount`/`bannedCount` (§2.1), `null` до `SETTLED`.
- `rounds[].blockers` (что мешает закрытию/расчёту; вычисляются только при `Tournament.status ∈ {OPEN, RUNNING}` — `roundBlockersApply`; у `DRAFT` и `FINISHED` и у `SETTLED`-раундов — пусто; `phase` — с учётом статуса турнира, §2.1; порядок — как в таблице):

| Код | Условие (`now = Clock.now()`) | `matchId` |
|---|---|---|
| `ON_HOLD_ALL_CANCELLED` | `holdReason = ALL_CANCELLED` | — |
| `ON_HOLD_MATCH_MOVED` | `holdReason = MATCH_MOVED` | — |
| `LOCK_PENDING` | `PENDING`, без паузы, `now >= lockAt` (воркер ещё не закрыл; дольше `LOCK_PENDING_WARN_MINUTES = 5` — UI подсказывает проверить воркер) | — |
| `MATCH_NOT_STARTED` | `LOCKED`, матч `SCHEDULED`, `startsAt > now` | да |
| `MATCH_IN_PROGRESS` | `LOCKED`, матч `LIVE` или (`SCHEDULED` и `startsAt <= now`), нет причины `RESULT_OVERDUE` | да |
| `MATCH_RESULT_OVERDUE` | `LOCKED`, у матча причина `RESULT_OVERDUE` | да |
| `MATCH_PROVIDER_POSTPONED` | `LOCKED`, у матча причина `PROVIDER_POSTPONED` (вместо `MATCH_NOT_STARTED`/`MATCH_IN_PROGRESS`/`MATCH_RESULT_OVERDUE`) | да |
| `SETTLE_PENDING` | `LOCKED`, без паузы, все не отменённые матчи `FINISHED` | — |

  Раунд `PENDING` с `now < lockAt` без паузы блокеров не имеет. Пауза (`ON_HOLD_*`) не мешает показывать блокеры матчей.
- `blockers` турнира: `NO_ROUNDS` — статус `OPEN`/`RUNNING`, раундов нет; `NO_OPEN_ROUNDS` — `RUNNING`, `aliveCount ≥ 2`, нет раундов `PENDING`/`LOCKED` (SPEC §9 п.1).
- `settlement` — только у `FINISHED`: `winners` (`publicName`, `walletSet`, `payoutStatus` выплаты этого турнира или `null`, порядок `publicName` ↑), `prizePerWinner`, `asset`, `payoutsPending`, `payoutsPaid`, `winnersWithoutWallet`. Выплаты отмечаются только в Payouts Queue; этот эндпоинт ничего не меняет.
- **Live в админке:** экран прогресса открывает поток `GET /api/tournaments/:id/live` (§2.1) как сигнал изменений и на каждое событие, кроме `ping`, перечитывает `GET .../progress` (не чаще раза в 1 с); без SSE — опрос `progress` каждые 15 с. Для `DRAFT` (поток 404) — без live.

### Users
| Метод | Путь | Описание | Аудит |
|---|---|---|---|
| GET | `/api/admin/users` | Email, `displayName`, кошелёк, `lastIp`, `deviceHash`, `isBanned`, `multiAccountFlag` (совпадение `lastIp` или `deviceHash` с другим аккаунтом, пустые значения не совпадают) | — |
| POST | `/api/admin/users/:id/ban` | `isBanned = true`, действует мгновенно (следующий же запрос игрока). В той же транзакции (SPEC §9 п.7, забаненный исключается из призов): все `ALIVE`- и `WINNER`-участия → `ELIMINATED`, `eliminationReason = BAN`, `eliminatedInRound` = `index` текущего незакрытого раунда турнира (`PENDING`/`LOCKED` с минимальным `index`; `null`, если нет); `PENDING`-выплаты пользователя **удаляются**, `PAID` не трогаются; `prizePerWinner` и выплаты других победителей не меняются (перераспределения нет). Ровно одна запись `USER_BAN`, `meta: { eliminatedEntryIds, deletedPayoutIds }`. Проверку победителя бан не запускает. Повтор для уже забаненного — 200 без записи. | `USER_BAN` |
| POST | `/api/admin/users/:id/unban` | `isBanned = false` (повтор — 200 без записи). Участия **не** восстанавливаются | `USER_UNBAN` |

### Payouts Queue
| Метод | Путь | Описание | Аудит |
|---|---|---|---|
| GET | `/api/admin/payouts` | Очередь: email, `displayName`, `walletAddress`, `amount`, `asset`, `status`, `paidAt`, `isBanned` пользователя; GGG-165: `kind` (`TOURNAMENT` \| `SEASON`), `tournamentId`, `seasonId`, `hold: { active, reason: CLUSTER \| MANUAL \| null, heldAt, releasedAt, releasedBy: { id, email } \| null, note }`, `clusterId` (кластер пользователя сейчас или `null`). Фильтры `status`, `onHold=true\|false`, `kind` (`adminPayoutsQuerySchema`) | — |
| POST | `/api/admin/payouts/:id/mark-paid` | PENDING → PAID, `paidAt = Clock.now()`. Повторно — 409 `ALREADY_PAID`. **GGG-165: удержание** — выплата на удержании (`heldAt ≠ null`, `holdReleasedAt = null`) → 409 `PAYOUT_ON_HOLD`, ничего не меняется. Если удержания нет, но пользователь **сейчас** в кластере и `shouldAutoHold` (удержание этой выплаты никогда не ставилось и не снималось) — выплата ставится на удержание `CLUSTER` (`heldAt = Clock.now()`, своя транзакция, журнал админа не пишется) и ответ 409 `PAYOUT_ON_HOLD`. Порядок проверок: `NOT_FOUND` → `ALREADY_PAID` → `PAYOUT_USER_BANNED` → `PAYOUT_ON_HOLD`. **Отметка — условный `UPDATE "Payout" SET status = 'PAID', "paidAt" = now WHERE id = ? AND status = 'PENDING' AND ("heldAt" IS NULL OR "holdReleasedAt" IS NOT NULL)`** (и пользователь не забанен — как раньше); 0 строк — ничего не изменено, ответ по свежему состоянию: выплаты нет → 404; `PAID` → 409 `ALREADY_PAID`; пользователь забанен → 409 `PAYOUT_USER_BANNED`; на удержании → 409 `PAYOUT_ON_HOLD`. Гонка с `hold` / `payout-hold-scan` (удержание закоммитилось между чтением и отметкой) поэтому не даёт `PAID` на удержании; вдобавок это запрещает CHECK `Payout_paid_not_on_hold_check` в БД (нарушение CHECK — тоже 409 `PAYOUT_ON_HOLD`, не 500). Выплата, удалённая при бане, — 404 `NOT_FOUND`; пользователь забанен — 409 `PAYOUT_USER_BANNED`, **в т.ч. при гонке с баном** (бан закоммитился между чтением выплаты и её отметкой): если отметка не прошла, ответ выбирается по свежему состоянию — пользователь `isBanned` → 409 `PAYOUT_USER_BANNED`; выплаты нет → 404 `NOT_FOUND`; выплата уже `PAID` → 409 `ALREADY_PAID`. В гонке ничего не меняется и журнал не пишется | `PAYOUT_MARK_PAID` |
| POST | `/api/admin/payouts/:id/hold` | GGG-165: ручное удержание, тело `{ note }` (3–500, `adminPayoutHoldBodySchema`). Только `PENDING` (`PAID` — 409 `ALREADY_PAID`; нет — 404). Уже на удержании — 200 без изменений и без записи. Иначе `heldAt = Clock.now()`, `holdReason = MANUAL`, `holdNote = note`, `holdReleasedAt = holdReleasedById = null`. Ответ `adminPayoutHoldResponseSchema` | `PAYOUT_HOLD` (`entityType = Payout`, `meta: { note }`) |
| POST | `/api/admin/payouts/:id/release-hold` | GGG-165: снять удержание, тело `{ note }`. Не на удержании — 409 `PAYOUT_NOT_ON_HOLD`; `PAID` — 409 `ALREADY_PAID`. Успех: `holdReleasedAt = Clock.now()`, `holdReleasedById` = админ, `holdNote = note` (`heldAt`/`holdReason` сохраняются для истории). После снятия система эту выплату автоматически не удерживает | `PAYOUT_HOLD_RELEASE` (`meta: { note, reason }` — причина снятого удержания) |

Создание выплаты (SPEC §9 п.1–2): в момент назначения `WINNER` (воркер после расчёта или ручной `FINISHED`, та же транзакция) система создаёт `Payout` (`PENDING`, снимок `walletAddress`), если у победителя есть кошелёк; если кошелька нет — создаётся при первом `PATCH /api/me` с кошельком. Забаненному выплата не создаётся. Не больше одной выплаты на (`userId`, `tournamentId`). Выплата только ручная (SPEC §7 п.5).
- `amount = Tournament.prizePerWinner = floor(prizePool × 100 / N) / 100`, где `N` — число назначенных `WINNER` на момент завершения турнира; значение фиксируется в транзакции завершения и не пересчитывается (бан победителя не увеличивает долю остальных, выплата, созданная позже при указании кошелька, берёт то же значение). Остаток от округления не распределяется. Пример: `prizePool = 100.01`, `N = 2` → `50.00` каждому.
- `asset` — из конфига `packages/shared` (`"USDT"`), в БД не хранится.
- **GGG-165:** у выплат турнира `kind = TOURNAMENT`, `tournamentId` задан, `seasonId = null`; у выплат приза сезона — `kind = SEASON`, `seasonId` задан, `tournamentId = null` (CHECK в БД), не больше одной на (`userId`, `seasonId`), `amount` = `SeasonPrize.amount`. **Любая** создаваемая выплата (победитель турнира, отложенная по кошельку, итоги сезона) в той же транзакции проверяется на кластер: пользователь в кластере → `heldAt = Clock.now()`, `holdReason = CLUSTER`. Бан (§6 «Users») удаляет `PENDING`-выплаты **любого** вида.

### Audit Log
| Метод | Путь | Описание |
|---|---|---|
| GET | `/api/admin/audit` | Журнал админ-действий, новые сверху; фильтры `entityType`, `entityId`, `actorId`, `action`. Элемент: `id, actor: { id, email }, action, entityType, entityId, meta, createdAt`. Только чтение |

### Tracking Links
| Метод | Путь | Описание | Аудит |
|---|---|---|---|
| GET / POST | `/api/admin/tracking-links` | Список (campaign, URL, clicks, registrations, qualifiedCount) / создать (`campaign`, `code?` — иначе генерируется; занятый код — 409 `DUPLICATE_CODE`) | POST: `TRACKING_LINK_CREATE` |
| PATCH / DELETE | `/api/admin/tracking-links/:id` | Изменить campaign / удалить (удаление — только без регистраций, иначе 409 `TRACKING_LINK_IN_USE`) | `TRACKING_LINK_UPDATE` / `TRACKING_LINK_DELETE` |

### Очки, сезоны и антифрод (GGG-165, SPEC §12)
Все пути — только `role = ADMIN` (401/403). Схемы — `packages/shared/src/schemas/points.ts`; функции — `points.ts` (`planLedgerDeltas`, `rankSeason`, `seasonPrizeWinners`, `seasonIdOf`, …) и `antifraud.ts` (`buildClusters`, `shouldAutoHold`, `isPayoutOnHold`). Время — `Clock.now()`. Пользователь не найден — 404.

| Метод | Путь | Описание | Аудит |
|---|---|---|---|
| GET | `/api/admin/users/:id/points` | Журнал очков пользователя, новые сверху, пагинация; фильтры `seasonId`, `reason` (`adminUserPointsQuerySchema`). `adminUserPointsResponseSchema`: `userId`, `balance`, `currentSeason: { id, points }`, `items[]` — как у игрока (§2.2) + `sourceId`, `subjectId`, `idempotencyKey`, `actor: { id, email } \| null`, `note` | — |
| POST | `/api/admin/users/:id/points/adjust` | Ручная корректировка, тело `adminPointsAdjustBodySchema` `{ amount: int ≠ 0, \|amount\| ≤ 100000, note: 3–500, requestId: uuid }`. Одна транзакция (строка пользователя `SELECT … FOR UPDATE`): `amount < 0` и `balance + amount < 0` → 422 `POINTS_BALANCE_NEGATIVE`; иначе запись `ADMIN_ADJUSTMENT` (`sourceType = ADMIN`, `sourceId = requestId`, `subjectId = null`, `awardKey = "ADMIN_ADJUSTMENT:<userId>:<requestId>"`, `idempotencyKey = awardKey + "#1"`, `seasonId = seasonIdOf(now)`, `actorId`, `note`) + аудит. **201** — `{ entry, balance }`. Повтор с тем же `requestId` и **тем же** телом (`amount`, `note`) (в т.ч. гонка — по уникальности ключа, не 500) — **200** с уже созданной записью и текущим балансом, без второй записи и без аудита; тот же `requestId` с **другим** `amount` или `note` — 409 `IDEMPOTENCY_CONFLICT`, ничего не меняется (админ видит, что вторая сумма не применена). Ключ включает `userId`: тот же `requestId` у другого пользователя — отдельная корректировка. Забаненному — можно | `POINTS_ADJUST` (`entityType = User`, `meta: { ledgerEntryId, amount, note, seasonId, balanceAfter }`) |
| GET | `/api/admin/users/:id/cluster` | `adminUserClusterResponseSchema`: `{ cluster }` — кластер пользователя (как элемент списка ниже) или `null` | — |
| GET | `/api/admin/antifraud/clusters` | Кластеры (`buildClusters` по всем `AccountSignal`, `ANTIFRAUD_CONFIG`), пагинация, фильтр `onHold=true` — только с выплатами на удержании. Порядок: `payoutsOnHold` ↓, `size` ↓, `id` ↑. Элемент `adminClusterSchema`: `id` (минимальный `userId` кластера), `size`, `members[]` (`userId`, `email`, `publicName`, `isBanned`, `walletAddress`, `createdAt`, `balance`, `payouts: { pending, onHold, paid }`; `userId` ↑), `links[]` (`kind`, `value`, `userIds` — общие значения; порядок `IP`, `DEVICE`, `WALLET`, затем `value`), `payoutsOnHold` | — |
| GET | `/api/admin/seasons` | `adminSeasonsResponseSchema`: сезоны как `/api/seasons` + `participants` (пользователей с записями в сезоне) и `finalizedAt` | — |
| GET | `/api/admin/seasons/:seasonId` | `seasonId` не `YYYY-MM` — 400; будущий — 404. `adminSeasonResponseSchema`: `season`, `finalizedAt`, `items[]` — рейтинг сезона (`rankSeason`, пагинация) с `userId`, `email`, `publicName`, `points`, `walletSet`, `clusterId`, `prize: { place, amount, asset } \| null` (по `SEASON_PRIZES`; у `FINALIZED` — из `SeasonPrize`); `prizes[]` — только у `FINALIZED`: `SeasonPrize` (место ↑) + `payout: { id, status, onHold } \| null` | — |
| POST | `/api/admin/seasons/:seasonId/finalize` | Подвести итоги, тело `{}`. `seasonId` — 400/404 как выше; `Clock.now() < seasonBounds(seasonId).endsAt` (в т.ч. текущий сезон) — 409 `SEASON_NOT_ENDED`; строка `Season` уже есть — 409 `SEASON_ALREADY_FINALIZED` (в т.ч. гонка — по PK `Season.id`, не 500). Одна транзакция: рейтинг (`rankSeason`) → `seasonPrizeWinners(SEASON_PRIZES)` → `Season { id, finalizedAt = now, finalizedById }` → `SeasonPrize` на каждое место → для победителя с `walletAddress` (и не забаненного) `Payout { kind: SEASON, seasonId, amount, walletAddress }` (`PENDING`; в кластере — удержание `CLUSTER`). 200 — как `GET /api/admin/seasons/:seasonId` | `SEASON_FINALIZE` (`entityType = Season`, `entityId = seasonId`, `meta: { prizes: [{ place, userId, points, amount, payoutId \| null, onHold }] }`) |

- **Начисления системы** (`ROUND_SURVIVED`, `EXACT_SKILL_SCORE`, `TOURNAMENT_WIN`) пишет только движок в транзакции события (§8 «Очки»), не HTTP.
- Значения `IP` / `DEVICE` / `WALLET` отдаются только в `links[]` и `members[].walletAddress` этих эндпоинтов; в `meta` аудита их нет (`FORBIDDEN_META_KEYS`).
- `AdminAuditLog.entityType` дополнен значением `Season` (`ENTITY_TYPES`).

## 7. Staging Simulator (только для QA)
Доступен **только** при `APP_ENV=staging` или `APP_ENV=preview` и только админу (не-админ — 403 `FORBIDDEN`). При `APP_ENV=development` или `APP_ENV=production` все пути отвечают 404 — роуты не регистрируются/не отвечают ещё до проверки сессии. Отсутствующий или невалидный `APP_ENV` (не из `development|staging|preview|production`, в т.ч. опечатка) — ошибка конфигурации: `loadConfig` (Zod, `packages/shared/src/config.ts`) бросает ошибку при старте и сервис (web, worker) не стартует (fail-fast, тоже fail-closed: симулятор недоступен). HTTP-контракта для этого случая нет.

| Метод | Путь | Описание |
|---|---|---|
| POST | `/api/staging/simulator/clock` | `{ "now": "ISO" }` или `{ "shiftSeconds": 3600 }` — сдвинуть/задать время `Clock`; сразу ставит в очередь задачу «tick» воркера (закрытие раундов с `lockAt <= now`, расчёт готовых раундов), т.к. отложенные задачи BullMQ живут по реальному времени |
| POST | `/api/staging/simulator/clock/reset` | Вернуть реальное время |
| POST | `/api/staging/simulator/matches/:id/result` | `{ "status": "FINISHED" \| "CANCELLED", "winner"?: "HOME" \| "DRAW" \| "AWAY", "homeScore"?: int, "awayScore"?: int }` — принудительный исход; проходит через ту же доменную логику и валидацию, что `cancel` / `override` (в т.ч. `overriddenBy` = вызывающий админ и запись `AdminAuditLog` `MATCH_CANCEL` / `MATCH_OVERRIDE` с `meta.via = "simulator"`) |
| POST | `/api/staging/simulator/rounds/:roundId/settle` | Запустить расчёт раунда (проверка идемпотентности повторным вызовом), включая проверку победителя (§8). Для уже `SETTLED`-раунда — ничего не меняет (пересчёт только через override) |
| PUT | `/api/staging/simulator/provider/fixtures/:externalId` | Задать, что вернёт fake-`SportsProvider` для матча: `{ "sport", "league", "home", "away", "startsAt": "ISO" \| null, "status", "winner"?, "homeScore"?, "awayScore"?, "competitionExternalId"?, "season"?, "stage"?, "venue"? }` (`status` — статус в терминах провайдера, в т.ч. `POSTPONED`, `SUSPENDED`, `ABANDONED`, `CANCELLED`, `AWARDED`; `startsAt = null` — новое время неизвестно; GGG-117: `competitionExternalId` + `season` — фикстура соревнования для `fetchCompetitionFixtures`, `stage`/`venue` — строки до 120). Состояние fake-провайдера хранится вне схемы БД (Redis) |
| PUT | `/api/staging/simulator/provider/competitions/:externalId` | GGG-117: задать соревнование каталога fake-провайдера: `{ "sport", "type": "LEAGUE" \| "CUP", "name", "country"?, "logoUrl"?, "currentSeason" }`. Redis, вне БД. Строку `Competition` в БД не создаёт (это делает `track` / bootstrap) |
| POST | `/api/staging/simulator/provider/sync` | Синхронно выполнить одну итерацию воркера синка против fake-провайдера (триггер `SIMULATOR`, приоритет квоты — как у синка живых матчей). Ответ `{ "created": n, "updated": n, "skippedOverridden": n, "skippedLocked": n, "quotaExhausted": bool }` (`skippedLocked` — матчи `SETTLED`-раундов и матчи, ранее отменённые синком; `quotaExhausted = true` — итерация пропущена/прервана квотой). Кроме обновления известных матчей импортирует фикстуры fake-провайдера из окна `[now − 1 д, now + 14 д]`, **у которых нет `competitionExternalId`** (GGG-117: фикстуры соревнований попадают в БД только через импорт соревнований) |
| POST | `/api/staging/simulator/provider/import-tracked` | GGG-117: синхронно выполнить одну итерацию **ежедневного импорта** (§8) по `Clock.now()` (триггер `SIMULATOR`). Ответ `{ "competitions": [{ "id", "created", "updated", "skippedOverridden", "skippedLocked", "error": null \| "PROVIDER_ERROR" \| "PROVIDER_QUOTA_EXHAUSTED" }] }` — по каждому tracked-соревнованию в порядке обработки |
| PUT | `/api/staging/simulator/provider/usage` | GGG-117: задать счётчик квоты на сегодня (UTC-сутки `Clock`): `{ "provider": string, "requests": int ≥ 0, "remainingReported"?: int ≥ 0 \| null }`. Для проверки исчерпания бюджета |
| POST | `/api/staging/simulator/seed` | Пересоздать фиксированный набор тестовых данных (см. ниже). Ответ: `{ "now": "ISO", "ids": { ... } }` |
| POST | `/api/staging/simulator/login-as` | `{ "userId": "..." }` — выдать вызывающему сессию указанного **не-админа** из seed (для E2E). Для админа-цели — 403 |

**fake-`SportsProvider`.** При `APP_ENV=staging|preview` воркер синка и `POST /api/admin/matches/import` используют реализацию `FakeSportsProvider` (`provider = "fake"`); реальный API-Sports на preview не вызывается. В любом другом `APP_ENV` fake-провайдер не регистрируется. Это реализация интерфейса `SportsProvider`, а не отдельная логика синка — проверяется тот же код.

**Набор `seed` (фиксированный, детерминированный).** Удаляет все игровые данные (с GGG-117 — также `Competition`, `MatchSyncLog`, `ProviderUsage` и состояние fake-провайдера в Redis; с GGG-165 — **все** `PointLedgerEntry` (в т.ч. корректировки, сделанные админами; журнал защищён триггером append-only, поэтому seed в своей транзакции сначала выполняет `SET LOCAL kiskis.ledger_maintenance = 'on'` — единственный разрешённый путь удаления, только в seed симулятора), `SeasonPrize`, `Season`, `AccountSignal` и выплаты любого вида — до удаления пользователей, FK `Restrict`) и всех пользователей с `role = PLAYER`; пользователи `ADMIN` (в т.ч. вызывающий) сохраняются. Ставит `Clock` на `now = 2027-03-10T12:00:00Z` (или на `{ "now" }` из тела; все даты ниже — относительно `now`). Создаёт:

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
| `matches.fake1` | FOOTBALL, без раунда, `source = API`, `provider = "fake"`, `externalId = "fake-1"`, `startsAt = now+1d`; та же запись заведена в fake-провайдере. GGG-117: `competitionId = competitions.epl`, `season = "2026"`, `stage = "Regular Season - 28"`, `venue = "Seed Arena"`; снимок `provider*` совпадает с матчем (`providerStatus = SCHEDULED`) |
| `competitions.epl` | GGG-117: `Competition` `provider = "fake"`, `externalId = "fake-epl"`, FOOTBALL, `LEAGUE`, `name = "Seed Premier"`, `country = "England"`, `currentSeason = "2026"`, `isTracked = true`, `lastSyncedAt = null` |
| `competitions.ucl` | `fake-ucl`, FOOTBALL, `CUP`, `"Seed Champions Cup"`, `country = "World"`, `"2026"`, tracked |
| `competitions.nba` | `fake-nba`, BASKETBALL, `LEAGUE`, `"Seed Hoops League"`, `country = "USA"`, `"2026-2027"`, tracked |
| `links.seed` | `TrackingLink` `code = "SEED1"`, `campaign = "Seed"` |
| `ledger` (GGG-165) | `PointLedgerEntry` (ключи `awardKey#1`, без `ids`): `p1`, `p2` — `ROUND_SURVIVED` +10 за `tRunR1` (`createdAt`: `p1` — `now−12h`, `p2` — `now−11h`); `p7`, `p8` — `TOURNAMENT_WIN` +100 за `tFinished` (`p7` — `now−5d`, `p8` — `now−5d+1s`); все — `seasonId = "2027-03"`. Прошлый сезон `"2027-02"` — `ADMIN_ADJUSTMENT` (актор — вызывающий админ, `note = "Seed"`): `p5` +40 (`2027-02-20T10:00:00Z`), `p3` +40 (`2027-02-22T10:00:00Z`), `p6` +25 (`2027-02-21T10:00:00Z`) |
| `signals` (GGG-165) | `AccountSignal` (`firstSeenAt = lastSeenAt = now`): `p3`, `p4` — `DEVICE = "seed-device-shared"`; `p5`, `p6` — `IP = "203.0.113.7"`; `p5` — `WALLET` (его кошелёк); `p7` — `WALLET` (его кошелёк). У `p5` задан `walletAddress` (EVM, отличается от `p7`) |

**Fake-провайдер после `seed` (GGG-117, только Redis, в БД этих матчей нет).** Каталог: `fake-epl`, `fake-ucl`, `fake-nba` (как в БД) и `fake-cup2` (FOOTBALL, `CUP`, `"Seed National Cup"`, `"England"`, `"2026"`; в БД нет — для `track`). Фикстуры соревнований (все `SCHEDULED`, кроме указанных; `season` = `currentSeason` соревнования):

| `externalId` | Соревнование | `startsAt` | Прочее |
|---|---|---|---|
| `fake-1` | `fake-epl` | `now+1d` | = `matches.fake1` |
| `fake-epl-2` | `fake-epl` | `now−3d` | `FINISHED`, `winner = HOME`, `2-1`, `stage = "Regular Season - 27"` |
| `fake-epl-3` | `fake-epl` | `now+10d` | `stage = "Regular Season - 29"` |
| `fake-epl-old` | `fake-epl` | `now−10d` | `FINISHED`, `HOME`, `1-0` — вне окна импорта |
| `fake-epl-far` | `fake-epl` | `now+40d` | вне окна импорта |
| `fake-ucl-1` | `fake-ucl` | `now+5d` | `stage = "Quarter-finals"`, `venue = "Seed Dome"` |
| `fake-nba-1` | `fake-nba` | `now+1d+2h` | BASKETBALL |
| `fake-cup2-1` | `fake-cup2` | `now+2d` | соревнование не отслеживается |

Ожидаемо сразу после `seed` и одного `POST .../provider/import-tracked`: созданы `fake-epl-2`, `fake-epl-3`, `fake-ucl-1`, `fake-nba-1` (всего `created = 4`, `fake-1` — без изменений); `counts` у `competitions.epl` — `past = 1`, `upcoming = 2`, у `ucl` и `nba` — `0 / 1`; `ProviderUsage.requests` у `fake` вырос ровно на 3 (по 1 запросу на соревнование; если между замерами не прошла итерация воркера синка — она тоже расходует квоту). Seed не создаёт матчей в БД сверх прежнего набора — KPI ниже не меняются.

Ожидаемые KPI сразу после `seed` (BE-20): `totalUsers` = число ADMIN + 8; `activeTournaments` = 3; `todaysFixtures` = 5 (`r2m1`, `r2m2`, `basket1`, `pendingToday`, `liveToday`); `pendingResults` = 3 (`pendingToday`, `liveToday`, `pendingYesterday`).

**Ожидаемо сразу после `seed` для сетки, пиков и прогресса (GGG-164, BE-49…BE-54).**
- `GET /api/tournaments/{tRunning}/grid` без сессии: `tournament.status = RUNNING`, `aliveCount = 2`, `totalCount = 2`, `currentRoundId = tRunR2`, `winners = []`, `my = null`; 2 раунда: `tRunR1` — `phase = SETTLED`, `survivedCount = 2`, `eliminatedCount = 0`, `bannedCount = 0`, `picksRevealed = true`, у `r1m1` `picks = { revealed: true, total: 2, HOME: 2, DRAW: 0, AWAY: 0 }`; `tRunR2` — `phase = OPEN`, `picksOpen = true`, `picksRevealed = false`, у `r2m1`/`r2m2` `picks.revealed = false`, `HOME/DRAW/AWAY = null`, счётчики раунда `null`.
- С сессией `p1` (`login-as`): `my.status = ALIVE`, `my.rounds[0].result = SURVIVED`, исходы `r1m1`, `r1m2` — `CORRECT`; `my.rounds[1].result = PENDING`, исходы `r2m*` — `OPEN` (прогнозов в `tRunR2` после `seed` нет).
- `GET .../rounds/{tRunR1}/picks`: `revealed = true`, 2 строки: `SeedAlpha` (`isMe` у `p1`), затем `Player-…` у `p2`, обе `result = SURVIVED`. `GET .../rounds/{tRunR2}/picks`: `revealed = false`, `items = []`, `revealAt = now+2h`.
- `GET /api/admin/tournaments/{tDraft}/readiness`: `ready = false`, `blockers = [{ code: "NO_ROUNDS", roundId: null, matchId: null }]`; `POST .../publish` — 409 `TOURNAMENT_NOT_READY`.
- `GET /api/admin/tournaments/{tRunning}/progress`: `canFinish = true`, `blockers = []`; `tRunR1` — `counts = { inPlay: 2, picksComplete: 2, picksMissing: 0, survived: 2, eliminated: 0, banned: 0 }`, `blockers = []`; `tRunR2` — `phase = OPEN`, `counts.inPlay = 2`, `picksComplete = 0`, `picksMissing = 2`, `blockers = []`. После сдвига часов на `+2h1m` и тика воркера: `tRunR2` `LOCKED`, `phase = CLOSED`, блокеры `MATCH_NOT_STARTED` для `r2m1`, `r2m2`.
- **GGG-165 (BE-55…BE-63):** `GET /api/seasons` — `current.id = "2027-03"` (`ACTIVE`), `items` = `["2027-03" ACTIVE, "2027-02" ENDED]`. `GET /api/seasons/2027-03/leaderboard` — 4 строки: 1 `SeedWinner` (100, `prize 50.00`), 2 `Player-…` у `p8` (100, `30.00`), 3 `SeedAlpha` (10, `20.00`), 4 `Player-…` у `p2` (10, `prize = null`). `2027-02` — 1 `p5` (40), 2 `p3` (40), 3 `p6` (25). `GET /api/me/points` за `p1` — `balance = 10`, `season = { id: "2027-03", points: 10, rank: 3 }`, 1 запись (`ROUND_SURVIVED`, `isCorrection = false`, `context.roundIndex = 1`). `GET /api/admin/antifraud/clusters` — 2 кластера по 2 участника: `{p3, p4}` (`DEVICE`) и `{p5, p6}` (`IP`), `payoutsOnHold = 0`; выплата `payouts.p7` — `hold.active = false`, `clusterId = null`. `POST /api/admin/seasons/2027-02/finalize` → призы: 1 `p5` 50.00 (выплата `SEASON` создана, **на удержании** `CLUSTER`), 2 `p3` 30.00 и 3 `p6` 20.00 (кошельков нет — выплат нет); `POST /api/admin/seasons/2027-03/finalize` → 409 `SEASON_NOT_ENDED`.
- Действия симулятора (часы, результат матча, расчёт, синк fake-провайдера, импорт) публикуют live-изменения так же, как воркер и админ (§8 «Live-публикация»); сдвиг/сброс часов — широковещательно (`kind = "clock"`): все открытые потоки получают `snapshot` с новым `serverNow`.

## 8. Фоновые задачи (worker, не HTTP)
- Синк матчей из `SportsProvider` (API-Sports: API-Football и API-Basketball; fake на staging/preview). Не перезаписывает статус/результат матча, у которого `overriddenAt` не `null` (ручное решение админа приоритетно), матча `SETTLED`-раунда и матча, уже отменённого синком.
- **Маппинг статусов провайдера** (SPEC §9 п.8): scheduled / not started → `SCHEDULED`; in play (таймы, перерыв, овертайм) → `LIVE`; finished (в т.ч. после овертайма / пенальти — победитель по итоговому результату провайдера) → `FINISHED` с `winner` и счётом; **cancelled / abandoned / awarded без результата → `CANCELLED`** (никто не выбывает; раунд с одними отменёнными матчами → `needsAdminDecision = true`).
  - **postponed / suspended:** если провайдер дал новое время и оно `≤ originalStartsAt + postponeGraceHours` (конфиг `packages/shared`, `48`; `originalStartsAt` записывается из текущего `startsAt` при первом переносе) — матч `SCHEDULED`, `startsAt` = новое время; если при этом новый `startsAt < Round.lockAt` — раунд получает `needsAdminDecision = true` (не закрывается и не рассчитывается до `postpone` админом). Иначе (позже порога или время неизвестно) → `CANCELLED`.
  - `overriddenBy`/`overriddenAt` синк не ставит; матч, ставший `CANCELLED` по синку, синк больше не меняет — вернуть может только админ через override. Таблица кодов API-Sports → статус — константа в `packages/shared`, покрыта unit-тестом (в т.ч. граница ровно 48 ч).
- **Снимок провайдера и история синка (GGG-117).** Каждое применение фикстуры (синк, импорт, ежедневный импорт, sync соревнования, resync, симулятор — общий код `syncFixtures`):
  - обновляет снимок `Match.providerStatus`, `providerStartsAt`, `providerWinner`, `providerHomeScore`, `providerAwayScore` (+ `providerSyncedAt = Clock.now()`, только если снимок изменился) — **для всех** матчей, включая пропускаемые (`overriddenAt`, `SETTLED`-раунд, отменён синком). Снимок не влияет на игру; изменение только снимка не считается `updated` и не пишет `MatchSyncLog`;
  - метаданные `competitionId` (по `Competition` с тем же `provider` и `externalId = competitionExternalId` фикстуры; соревнования нет в БД — не меняется), `season`, `stage`, `venue` (если провайдер дал не `null`) — пишутся как и прочие поля матча; у пропускаемых матчей — тоже (без `MatchSyncLog`), игровые поля пропускаемых матчей не меняются;
  - при `created` / `updated` пишет `MatchSyncLog` (`kind`, `trigger`, `changes: { поле: { from, to } }` по полям `status`, `winner`, `homeScore`, `awayScore`, `startsAt`, `originalStartsAt`, `league`, `home`, `away`, логотипы, `competitionId`, `season`, `stage`, `venue`; при `CREATED` — `from = null`) в той же транзакции, что и изменение. Повтор того же снимка ничего не пишет (идемпотентно).
  - `ProviderFixture` расширяется полями `competitionExternalId?`, `season?`, `stage?`, `venue?`; `SportsProvider` — методами `searchCompetitions({ sport, country?, name?, type? })`, `getCompetition(sport, externalId)` (с текущим сезоном) и `fetchCompetitionFixtures({ sport, competitionExternalId, season, from, to })` (API-Football: `/fixtures?league&season&from&to`, API-Basketball: `/games?league&season` с фильтром окна — по 1 запросу). Реализуются в `ApiSportsProvider` и `FakeSportsProvider`.
- **Ежедневный импорт соревнований (GGG-117, SPEC §10.3).** Повторяемая задача BullMQ `competitions-import` раз в сутки (03:00 UTC реального времени; окно и «сегодня» — по `Clock`). Для каждого `Competition` с `isTracked = true` активного провайдера (порядок: `lastSyncedAt` ↑, `null` первыми — при нехватке квоты соревнования чередуются): `currentSeason = null` → запросить текущий сезон у провайдера; затем `fetchCompetitionFixtures` за `currentSeason` в окне `[now − 7 д, now + 30 д]` и `syncFixtures(create: true)` (триггер `DAILY_IMPORT`). Успех — `lastSyncedAt = now`, `lastSyncError = null`; сбой провайдера — `lastSyncError = "PROVIDER_ERROR"`, переход к следующему; квота исчерпана — обработка прекращается, необработанным `lastSyncError = "PROVIDER_QUOTA_EXHAUSTED"`. Админ-журнал не пишет. Повтор в те же сутки ничего не меняет (идемпотентно). **Догоняющий запуск:** при старте воркера, если есть tracked-соревнование активного провайдера с `lastSyncedAt = null` или старше 24 ч по `Clock`, итерация ставится в очередь сразу (один раз на старт; та же задача и правила) — пропущенный из-за простоя запуск в 03:00 не откладывает автоподтягивание на сутки. Unit-тест: условие догоняющего запуска по `Clock`. Синк живых/сегодняшних матчей (выше) остаётся каждые 5–10 мин.
- **Набор соревнований по умолчанию (GGG-117, SPEC §10.2).** При старте воркера — идемпотентный create-only upsert по `(provider, externalId)` из константы `DEFAULT_COMPETITIONS` (`packages/shared`) для активного провайдера: существующие строки (в т.ч. с `isTracked = false`) не меняются, новые создаются с `isTracked = true`, `currentSeason = null`. Запросов к провайдеру не делает. API-Sports (id лиг сверить с `/leagues?id=` при реализации): футбол — `39` Premier League, `140` La Liga, `135` Serie A, `78` Bundesliga, `61` Ligue 1, `2` UEFA Champions League, `3` UEFA Europa League, `848` UEFA Europa Conference League; баскетбол — `12` NBA, `120` EuroLeague. Fake (staging/preview) — `fake-epl`, `fake-ucl`, `fake-nba` (как в `seed`).
- **Квота провайдера (GGG-117, SPEC §10.4).** Конфиг `packages/shared` (Zod, fail-fast): `API_SPORTS_DAILY_BUDGET` (целое ≥ 1, по умолчанию `100`) и `API_SPORTS_QUOTA_RESERVE` (целое ≥ 0, по умолчанию `20`, строго меньше бюджета) — на **каждое** имя провайдера (`api-sports:football`, `api-sports:basketball`, `fake`) отдельно. Перед каждым HTTP-запросом (у fake — каждым вызовом метода провайдера) атомарно увеличивается `ProviderUsage.requests` за (provider, UTC-сутки `Clock.now()`), только если `requests` меньше лимита: для синка живых матчей и `simulator/provider/sync` — `budget`, для остального (каталог, track, sync соревнования, resync, импорт, ежедневный импорт) — `budget − reserve`; `remainingReported = 0` за сегодня — тоже исчерпано. Не увеличилось — запрос не выполняется, ошибка `PROVIDER_QUOTA_EXHAUSTED` (HTTP-эндпоинты — 429; воркер синка пропускает итерацию с записью в лог). После ответа API-Sports сохраняется заголовок `x-ratelimit-requests-remaining` в `remainingReported`. Покрыто unit-тестом (граница лимита, резерв, параллельные инкременты).
- **Закрытие приёма** прогнозов в `lockAt` (раунд → `LOCKED`), время — по `Clock`. Если все матчи раунда `CANCELLED` — `needsAdminDecision = true`. Раунд, уже имеющий `needsAdminDecision = true` из-за переноса матча раньше `lockAt`, не закрывается. Если турнир раунда `OPEN` — в той же транзакции турнир → `RUNNING`. Раунды турниров `DRAFT`/`FINISHED` не обрабатываются.
- **Расчёт раунда** после завершения всех его не отменённых матчей (раунд → `SETTLED`, выбывание); раунд с `needsAdminDecision = true` не рассчитывается и никого не выбивает. Все задачи идемпотентны.
- Правило расчёта (SPEC §2.2): по каждому `ALIVE`-участию берутся все не `CANCELLED` матчи раунда; нет прогноза хотя бы на один — `ELIMINATED` (пропуск = выбытие); хотя бы один `pick ≠ winner` — `ELIMINATED`; иначе остаётся `ALIVE`. Выбывшим: `eliminatedInRound = Round.index`, `eliminationReason = ROUND`. `skillScore` на выбывание не влияет. Покрывается unit-тестами Vitest (AGENTS §8).
- **Очки (GGG-165, SPEC §12.1–12.2).** В транзакции расчёта раунда `R` (и пересчёта по override / отмене, SPEC §9 п.4) движок сверяет слоты раунда: цели `roundAwardTargets(R, entries, predictions)` — `entries` = участия, бывшие `ALIVE` перед расчётом `R` (у незабаненных пользователей), `survived` — по правилу расчёта; `predictions` = их прогнозы на не `CANCELLED` `FINISHED`-матчи `R` с `exact = isExactSkillScore`; `existing` = записи `sourceType = ROUND`, `sourceId = R` пользователей, **не** забаненных сейчас. `planLedgerDeltas(targets, existing)` → `createMany` записей (`seasonId = seasonIdOf(Clock.now())`, `createdAt = Clock.now()`). При назначении `WINNER` (ниже и ручной `FINISHED`) — так же `tournamentWinTargets`. Нарушение уникальности `idempotencyKey` (параллельный расчёт) — транзакция повторяется целиком (не 500, без дубля). **Граница месяца и итоги сезона:** каждая транзакция, пишущая журнал (расчёт, пересчёт, победитель, `adjust`), первой операцией берёт `pg_advisory_xact_lock_shared(LEDGER_SEASON_LOCK_KEY)` и **после** этого читает `Clock.now()` для `seasonId`; `finalize` берёт тот же ключ эксклюзивно (`pg_advisory_xact_lock`) до проверок. Значит, запись, начатая до полуночи, либо попадает в сезон до подведения итогов (finalize ждёт её коммита), либо после — уже в новый месяц. Страховка в БД — триггер `PointLedgerEntry_season_open`: вставка в сезон с существующей строкой `Season` отклоняется (SQLSTATE `LP002`) → транзакция повторяется с новым `Clock.now()`. `LEDGER_SEASON_LOCK_KEY` — константа `packages/shared`. Журнал — append-only и **в БД**: триггеры `PointLedgerEntry_no_update_delete` / `_no_truncate` отклоняют `UPDATE` / `DELETE` / `TRUNCATE` (SQLSTATE `LP001`), кроме seed (§7). Форма записи (причина ↔ источник ↔ `subjectId`/`actorId`/`note`) и формат `idempotencyKey = awardKey#n` — CHECK-и миграции. Повторный расчёт / тик / `simulator/rounds/:id/settle` новых записей не даёт. Unit-тесты: первый расчёт, повтор, пересчёт в обе стороны («воскрешение» и выбывание), отменённый матч в `SETTLED`-раунде, `A = 0` (кандидаты-победители без `ROUND_SURVIVED`), граница месяца.
- **Удержание выплат (GGG-165, SPEC §12.5).** Повторяемая задача BullMQ `payout-hold-scan` раз в `ANTIFRAUD_CONFIG.holdScanEveryMinutes` (15): кластеры по `Clock.now()`; каждой выплате `PENDING`, для которой `shouldAutoHold(payout, inCluster)`, — `heldAt = now`, `holdReason = CLUSTER` (условный `UPDATE … WHERE heldAt IS NULL AND holdReleasedAt IS NULL AND status = 'PENDING'`, идемпотентно). Админ-журнал не пишет. Та же проверка — при создании любой выплаты (в её транзакции) и в `mark-paid` (§6). Банов не делает.
- **Проверка победителя** (SPEC §9 п.1) — в той же транзакции сразу после расчёта (и после пересчёта по override): `A` = число `ALIVE` в турнире.
  - `A = 1` → участие `WINNER`, турнир `FINISHED`;
  - `A = 0` → кандидаты = участия, бывшие `ALIVE` перед этим расчётом (выбыли в этом раунде с `eliminationReason = ROUND`); турнир `FINISHED`; если кандидатов нет — `FINISHED` без победителей;
  - `A ≥ 2` → без изменений (турнир остаётся `RUNNING`, даже если раундов `PENDING`/`LOCKED` больше нет). Ручной `FINISHED` — кандидаты = все `ALIVE`.
  - **Тайбрейк кандидатов:** `WINNER` — кандидаты с максимальным числом точно угаданных `skillScore` в турнире (по `Match.homeScore`/`awayScore`, только матчи раундов турнира); при равенстве — все равные. Остальные кандидаты → `ELIMINATED`, `eliminationReason = ROUND`, `eliminatedInRound` = индекс рассчитанного раунда (при ручном `FINISHED` — последнего `SETTLED`, `null`, если его нет). У `WINNER` `eliminatedInRound = null`, `eliminationReason = null`.
  - При назначении `WINNER` фиксируется `Tournament.prizePerWinner` и создаются выплаты (§6 «Создание выплаты»). Покрывается unit-тестами Vitest: `A = 1`, `A = 0` (тайбрейк: один лучший / делёж при равенстве), `A ≥ 2` без раундов, ручной `FINISHED` с тайбрейком, повторный запуск, пересчёт с «воскрешением».
- **Live-публикация (GGG-164, SPEC §11.6).** После **коммита** каждой транзакции, меняющей данные сетки — синк/импорт/resync матча, override/отмена/перенос времени, сохранение или изменение прогноза игроком (`kind = "match"`, `matchIds` — матчи прогноза: обновляет `picks.total` в событии `match`; распределение 1/X/2 до `lockAt` по-прежнему `null`), закрытие приёма и пауза, расчёт и пересчёт, перенос и правка раунда, статус турнира, вступление, бан, действия симулятора, — пишущий процесс (web или worker) публикует в Redis pub/sub сообщение `liveUpdateMessageSchema` `{ tournamentId, kind: "match" | "round" | "tournament" | "entries" | "clock", matchIds? }` в канал `live:tournament:<id>` (`liveTournamentChannel`), сдвиг часов симулятора — в `live:all` (`tournamentId = null`). Матч без раунда сообщений не порождает. Сообщение — только сигнал: данные для клиента web читает из БД сам (`kind = "match"` → событие `match` по каждому `matchId`; прочие → `snapshot`). Ошибка публикации логируется и не откатывает транзакцию; потерянное сообщение компенсируется снимком при переподключении и polling (§2.1). Новой таблицы нет. Частота синка живых матчей не меняется (§8 «Квота», SPEC §10.3–10.4).
