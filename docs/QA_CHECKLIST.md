# docs/QA_CHECKLIST.md — чек-лист приёмки MVP

Владельцы: Backend QA и Frontend / E2E QA. Файл растёт с каждым найденным багом (новый сценарий = регресс).
Оба контура запускаются на **preview-окружении PR** после зелёного CI. Playwright (контур 2) запускается в **GitHub Actions** против URL preview-деплоя PR (SPEC §7 п.8). Симулятор времени и исходов (`/api/staging/simulator/*`) доступен только на staging/preview.
Базовые данные — `POST /api/staging/simulator/seed` (фиксированный набор, `API_CONTRACT.md` §7); ключи вида `users.p3`, `matches.r2m1` ниже — из ответа `seed.ids`. Вход за игрока seed — `POST /api/staging/simulator/login-as`.

Обозначения: `[ ]` не проверено, `[x]` пройдено, `[!]` bug-found.

## Контур 1 — Backend QA (API, Vitest, граничные кейсы)

### BE-01. Прогноз на границе дедлайна
- [ ] **Шаги:** через симулятор выставить время `lockAt − 1 c` и отправить прогноз; затем `lockAt + 1 c` и отправить прогноз.
- [ ] **Приёмка:** до дедлайна прогноз принят (200); после — 422 `ROUND_LOCKED`, в БД ничего не появилось/не изменилось; после tick воркера раунд в статусе `LOCKED`. Проверка идёт по `Clock`, даже если воркер ещё не перевёл раунд.

### BE-02. Двойной клик и повторный запрос на один матч
- [ ] **Шаги:** отправить один и тот же прогноз дважды подряд и параллельно.
- [ ] **Приёмка:** одна запись `Prediction` (unique по `entryId` + `matchId`), второй вызов идемпотентен, без 500.

### BE-03. Матч отменён после приёма прогнозов
- [ ] **Шаги (а):** в раунде из 2+ матчей принять прогнозы, админом отменить **один** матч (`cancel`), завершить остальные, запустить расчёт.
- [ ] **Приёмка (а):** статус `CANCELLED`, `overriddenBy`/`overriddenAt` заполнены, никто не выбывает из-за отменённого матча, `needsAdminDecision = false`, раунд рассчитывается по остальным матчам.
- [ ] **Шаги (б):** отменить **все** матчи раунда, запустить расчёт.
- [ ] **Приёмка (б):** `needsAdminDecision = true`, раунд не рассчитан, никто не выбыл. Дальнейший перенос — BE-24.

### BE-04. Ничья (футбол) и запрет X (баскетбол)
- [ ] **Шаги (а):** в раунде `tRunR2` (FOOTBALL) `p1` выбирает `DRAW`, `p2` — `HOME` на `r2m1`, оба угадывают `r2m2`; симулятором завершить `r2m1` с `winner = DRAW`, `r2m2` — с их исходом; рассчитать раунд.
- [ ] **Приёмка (а):** `p2` — `ELIMINATED` с `eliminatedInRound = 2`; `p1` — единственный выживший → `WINNER`, `tRunning` → `FINISHED` (SPEC §9 п.1, см. BE-23); покрыто unit-тестом.
- [ ] **Шаги (б):** игрок в `tOpenBasket` отправляет `pick = DRAW` на `basket1`; админ делает override `basket1` с `winner = DRAW`.
- [ ] **Приёмка (б):** 422 `PICK_NOT_ALLOWED`, прогноз не сохранён; override — 400 `VALIDATION_ERROR`, матч не изменился.

### BE-05. Повторный запуск cron или вебхука расчёта
- [ ] **Шаги:** вызвать расчёт раунда (`settle`) два и более раз, в т.ч. параллельно.
- [ ] **Приёмка:** результат не меняется, выбывание не применяется дважды.

### BE-06. Доступ к чужим данным и админ-API
- [ ] **Шаги:** игрок A открывает `GET /api/tournaments/:id`, `/leaderboard`, `/api/me`; обычный пользователь вызывает каждый `/api/admin/*`; аноним вызывает `/api/me` и `/api/admin/*`.
- [ ] **Приёмка:** в ответах нет `email`, `walletAddress`, `lastIp`, `deviceHash` и прогнозов игрока B; `/api/admin/*` — 403 `FORBIDDEN` для игрока и 401 для анонима.

### BE-07. Пропуск прогноза
- [ ] **Шаги:** в `tRunR2` (2 матча) `p1` отправляет прогноз только на `r2m1` (и угадывает его), `p2` угадывает оба; сдвинуть `Clock` за `lockAt`, завершить матчи, рассчитать.
- [ ] **Приёмка:** `p1` — `ELIMINATED`, `eliminatedInRound = 2` (пропуск = выбытие, SPEC §2.2); `p2` — `WINNER` (единственный выживший). Если пропущенный матч `CANCELLED` — `p1` не выбывает. Случай «игрок без единого прогноза» покрыт unit-тестом.

### BE-08. Ручное создание матча и логотипы
- [ ] **Шаги:** в админке создать матч вручную (`source = MANUAL`, league, логотипы), загрузить логотипы; импортировать матч из API повторно.
- [ ] **Приёмка:** матч появляется в выборе турнира, логотипы отображаются игроку; импортированный матч (API) не дублируется.

### BE-09. Ручной override отменённого матча
- [ ] **Шаги:** перевести матч в `CANCELLED`, затем через override выставить результат или повторно активировать.
- [ ] **Приёмка:** изменение записано в `overriddenBy` и `overriddenAt`, в `AdminAuditLog` есть запись `MATCH_OVERRIDE`; `status = FINISHED` без `winner` — 400; выбывание пересчитывается один раз. Override в `SETTLED`-раунде — BE-25.

### BE-10. Бан мультиаккаунта
- [ ] **Шаги:** админ банит игрока (`isBanned = true`), сразу после этого игрок отправляет прогноз.
- [ ] **Приёмка:** новый прогноз и вступление в турнир отклоняются с 403 `USER_BANNED` без повторного входа; уже сохранённые данные не теряются; после `unban` прогноз снова принимается; в `AdminAuditLog` есть `USER_BAN` и `USER_UNBAN`.

### BE-11. Забаненный игрок среди победителей (SPEC §9 п.7)
- [ ] **Шаги:** после `seed` забанить `users.p7` (WINNER в `tFinished`, `Payout` `PENDING`); вызвать `mark-paid` для `payouts.p7`; через `login-as` за `users.p8` (второй WINNER, без кошелька) указать кошелёк. Затем забанить `p8`.
- [ ] **Приёмка:** `p7` — `ELIMINATED`, `eliminationReason = BAN`; `payouts.p7` удалена в той же транзакции, одна запись `USER_BAN` с `meta.deletedPayoutIds`; `mark-paid` — 404 `NOT_FOUND`; выплата `p8` создана с `amount = 50.00` (не 100.01 — перераспределения нет); после бана `p8` его `PENDING`-выплата тоже удалена. `PAID`-выплата при бане не удаляется (unit-тест). Гонка `mark-paid` с баном (unit/API-тест: бан коммитится между чтением выплаты и отметкой) — 409 `PAYOUT_USER_BANNED`, не `ALREADY_PAID`; выплата не `PAID`, записи `PAYOUT_MARK_PAID` нет.

### BE-12. skillScore
- [ ] **Шаги:** отправить прогноз с `skillScore` `2-0` (футбол) и `101-98` (баскетбол), без него и с некорректным значением (`abc`, `<script>`, `1000-0`, `100-100` для баскетбола); затем рассчитать раунд, где два выживших отличаются только точным счётом.
- [ ] **Приёмка:** корректные варианты принимаются, некорректные — 400 `VALIDATION_ERROR`, в БД ничего не меняется; `skillScore` не влияет на выбывание; в лидерборде при равенстве выше игрок с большим числом точных `skillScore`.

### BE-13. Вступление в турнир
- [ ] **Шаги:** `p3` вступает в `tOpen`; повторно в `tOpen`; в `tDraft`, `tRunning`, `tFinished`; во второй турнир `tOpenBasket`, будучи `ALIVE` в `tOpen`.
- [ ] **Приёмка:** 200 и `Entry` ALIVE; затем 409 `ALREADY_JOINED`; 404 `NOT_FOUND` для `DRAFT`, 409 `TOURNAMENT_NOT_OPEN` для `RUNNING`/`FINISHED`; 409 `ACTIVE_TOURNAMENT_EXISTS`.
- [ ] **Шаги (выбывший / победитель):** `p7` (`WINNER` в `FINISHED`-турнире) вступает в `tOpen`; `p2` после выбывания в `tRunning` (как в BE-04 а, `Clock` раньше `now + 4h`) вступает в `tOpenBasket`; `p3` вступает в `tOpen`, админ банит и разбанивает `p3`, `p3` вступает в `tOpenBasket`.
- [ ] **Приёмка:** все три вступления — 200 (активный = `ALIVE` в `OPEN`/`RUNNING`, SPEC §9 п.6; участие, выбывшее по бану, тоже не активно).

### BE-14. Переходы статусов турнира
- [ ] **Шаги:** админ переводит турнир `DRAFT→OPEN→RUNNING→FINISHED`; пробует `DRAFT→RUNNING`, `FINISHED→OPEN`, `RUNNING→OPEN`; удаляет турнир не в `DRAFT`.
- [ ] **Приёмка:** шаги вперёд — 200; остальное — 409 `INVALID_STATUS_TRANSITION`, статус не изменился; каждый успешный переход есть в `AdminAuditLog`; турнир `DRAFT` не виден в `GET /api/tournaments`.

### BE-15. Прогноз: не участник, выбывший, чужой или отменённый матч
- [ ] **Шаги:** прогноз от неучастника; от выбывшего; с `matchId` из другого раунда; на `CANCELLED` матч; пакет из корректного и некорректного элемента.
- [ ] **Приёмка:** 403 `NOT_PARTICIPANT`; 422 `ENTRY_ELIMINATED`; 422 `MATCH_NOT_IN_ROUND`; 422 `MATCH_NOT_PREDICTABLE`; при ошибке в пакете не сохраняется ни один элемент.

### BE-16. Инвариант `lockAt` и состав раунда
- [ ] **Шаги:** поставить `lockAt` позже начала самого раннего матча раунда; добавить в раунд матч со `startsAt < lockAt`; задать состав из 0 и из 6 матчей; добавить матч `BASKETBALL` в раунд FOOTBALL-турнира; изменить `lockAt` или состав у `LOCKED`- и у `SETTLED`-раунда (`tRunR1`); задать состав `tRunR2` = `r2m1`, `r2m2` + матч раунда `tOpenR1` (id — из `GET /api/admin/matches?roundId=<tOpenR1>`; по спорту, времени и статусу он допустим, мешает только чужой раунд); создать в `tOpen` раунд с `index = 1` (занят `tOpenR1`), в т.ч. двумя параллельными запросами с новым `index = 2`.
- [ ] **Приёмка:** 422 `LOCK_AFTER_KICKOFF`; 422 `LOCK_AFTER_KICKOFF`; 400 `VALIDATION_ERROR` (допустимо 1–5); 422 `SPORT_MISMATCH`; 409 `ROUND_NOT_EDITABLE` для `LOCKED` и `SETTLED`; 409 `MATCH_IN_OTHER_ROUND` (составы `tRunR2` и `tOpenR1` не изменились); 409 `ROUND_INDEX_TAKEN`; из параллельных — один 200 и один 409 `ROUND_INDEX_TAKEN` (не 500); данные не изменились, лишних записей журнала нет.

### BE-17. Синк провайдера не затирает ручное решение
- [ ] **Шаги:** на preview (fake-провайдер): `PUT /api/staging/simulator/provider/fixtures/fake-1` со `status = FINISHED, winner = HOME`; `POST .../provider/sync`; админ делает `override` `matches.fake1` на `winner = AWAY`; снова задать у провайдера `winner = HOME` и вызвать `sync`; отдельно — `cancel` другого импортированного матча и `sync`.
- [ ] **Приёмка:** после первого `sync` матч `FINISHED/HOME`; после override — `AWAY`; второй `sync` возвращает `skippedOverridden ≥ 1`, матч остался `AWAY` (и отменённый остался `CANCELLED`); дубля по `provider + externalId` нет.

### BE-18. Журнал админ-действий
- [ ] **Шаги:** выполнить по одному действию: создать турнир, создать раунд, задать состав раунда, перенести раунд, создать матч, отменить его **дважды**, override, бан **дважды**, разбан, отметить PAID, вручную завершить турнир, создать трекинг-ссылку, загрузить логотип, выставить результат через `simulator/matches/:id/result`, завести у fake-провайдера новую фикстуру (`PUT /api/staging/simulator/provider/fixtures/fake-audit`) и импортировать матчи `POST /api/admin/matches/import` **дважды** с тем же телом (диапазон `from`–`to` покрывает её `startsAt`); открыть `GET /api/admin/audit?entityId=...`.
- [ ] **Приёмка:** на каждое действие ровно одна запись с верными `actor`, `action` (`TOURNAMENT_CREATE`, `ROUND_CREATE`, `ROUND_MATCHES_SET`, `ROUND_POSTPONE`, `MATCH_CREATE`, `MATCH_CANCEL`, `MATCH_OVERRIDE`, `USER_BAN`, `USER_UNBAN`, `PAYOUT_MARK_PAID`, `TOURNAMENT_STATUS`, `TRACKING_LINK_CREATE`, `MATCH_IMPORT`), `entityType`, `entityId`, `createdAt` (время `Clock`); повторные `cancel` и `ban` новых записей не дают; первый импорт с изменениями — одна запись `MATCH_IMPORT` с `meta.matchIds`, второй (без изменений) — записи нет; загрузка логотипа записи не даёт (исключение контракта); действие симулятора записано с `actorId` админа и `meta.via = "simulator"`; в `meta` нет `email`/`walletAddress`/`lastIp`/`deviceHash`; игрок получает 403 на `/api/admin/audit`.

### BE-19. Доступ к симулятору
- [ ] **Шаги:** на preview вызвать `/api/staging/simulator/*` админом, игроком и анонимом; в Vitest поднять обработчики с `APP_ENV=production` и `APP_ENV=development`.
- [ ] **Приёмка:** админ — 200, игрок — 403, аноним — 401; при `production`/`development` любой путь симулятора — 404 даже для админа.
- [ ] **Конфиг (fail-fast):** без `APP_ENV` или с невалидным значением (напр. `qa`, `Staging`) `loadConfig` бросает ошибку с упоминанием `APP_ENV` (unit-тест `packages/shared/src/config.test.ts`, оба случая) — процесс web/worker не стартует. HTTP-проверки для этого случая нет.

### BE-20. KPI Dashboard
- [ ] **Шаги:** вызвать `seed` (ставит `Clock` на `2027-03-10T12:00:00Z`), сразу открыть `GET /api/admin/dashboard`.
- [ ] **Приёмка:** `totalUsers` = число ADMIN + 8, `activeTournaments` = 3, `todaysFixtures` = 5, `pendingResults` = 3 (раскладка — `API_CONTRACT.md` §7, набор `seed`).

### BE-21. Трекинг-ссылки в админке
- [ ] **Шаги:** создать ссылку без `code` и с занятым `code`; удалить ссылку без регистраций и с регистрацией; открыть `/r/<неизвестный>`.
- [ ] **Приёмка:** код сгенерирован; 409 `DUPLICATE_CODE`; удаление — 200 и 409 `TRACKING_LINK_IN_USE`; неизвестный код — редирект без изменения счётчиков.

### BE-22. Загрузка логотипа
- [ ] **Шаги:** загрузить PNG до 1 МБ, SVG, PNG больше 1 МБ, не-админом; файл больше 1 МБ + 64 КБ без заголовка `Content-Length` (`Transfer-Encoding: chunked`). Затем анонимно открыть полученный `url` (`GET /api/uploads/logos/<name>`), а также `GET /api/uploads/logos/../x.png`, `.../<32 hex>.svg` и несуществующее имя.
- [ ] **Приёмка:** 200 с `url`; 400; 400; 403; chunked — 400 `VALIDATION_ERROR`, файл не сохранён. `GET` по `url` — 200, `Content-Type` = тип файла, есть `X-Content-Type-Options: nosniff` и `Content-Security-Policy: default-src 'none'; sandbox`; кривые и несуществующие имена — 404 `NOT_FOUND`.

### BE-23. Победитель: последний выживший и делёж (SPEC §9 п.1–2)
- [ ] **Шаги (а):** после `seed` в `tRunR2` `p1` угадывает оба матча, `p2` ошибается в `r2m1`; симулятором завершить матчи и рассчитать раунд; затем за `p1` `PATCH /api/me` с кошельком.
- [ ] **Приёмка (а):** `p1` — `WINNER`, `p2` — `ELIMINATED`, `tRunning` — `FINISHED` без ручного действия; после указания кошелька у `p1` появляется `Payout` `PENDING`, `amount = 50.00`, `asset = "USDT"`, снимок кошелька; повторный `PATCH /api/me` второй выплаты не создаёт.
- [ ] **Шаги (б):** заново `seed`; `p1` и `p2` оба ошибаются в `r2m1`; рассчитать.
- [ ] **Приёмка (б):** прогнозы без `skillScore` → равный тайбрейк → оба `WINNER` (`eliminatedInRound = null`), `tRunning` — `FINISHED`, `prizePerWinner = 25.00`; выплаты при указании кошельков — по `25.00`.
- [ ] **Шаги (г):** заново `seed`; оба ошибаются в `r2m1`, оба угадывают `r2m2`, но `p1` указал точный счёт `r2m2` в `skillScore`; рассчитать.
- [ ] **Приёмка (г):** тайбрейк: `p1` — `WINNER`, `p2` — `ELIMINATED` с `eliminatedInRound = 2`; `prizePerWinner = 50.00`.
- [ ] **Шаги (в):** заново `seed`; `p1` и `p2` оба угадывают `tRunR2`; рассчитать; затем админом `POST /api/admin/tournaments/:id/status` `FINISHED`.
- [ ] **Приёмка (в):** после расчёта оба `ALIVE`, турнир остаётся `RUNNING` (раундов больше нет); после ручного `FINISHED` (без `skillScore` — равный тайбрейк) оба `WINNER`, запись `TOURNAMENT_STATUS` с `meta.winnerEntryIds`. Ручной `FINISHED`, пока `tRunR2` `LOCKED` и не рассчитан, — 409 `INVALID_STATUS_TRANSITION`.
- [ ] **Приёмка (общая):** повторный `settle` ничего не меняет, выплаты не дублируются; `payouts.p7.amount = 50.00` (floor(100.01 / 2), остаток не распределён). Покрыто unit-тестами.

### BE-24. Перенос раунда (SPEC §9 п.3)
- [ ] **Шаги:** в `tRunR2` `p1` и `p2` делают прогнозы; сдвинуть `Clock` за `lockAt` (раунд `LOCKED`); отменить `r2m1` и `r2m2` (`needsAdminDecision = true`); `PATCH /api/admin/rounds/:tRunR2` с `postpone: true` и `lockAt` в прошлом; затем с `lockAt = now + 1h`; задать новый состав (`PUT .../matches`) из `matches.fake1`; `p1` меняет прогноз; попытка `postpone` для `tRunR1` (`SETTLED`).
- [ ] **Приёмка:** `lockAt` в прошлом — 422 `LOCK_IN_PAST`; успешный перенос — раунд `PENDING`, `postponedAt` = время `Clock`, `needsAdminDecision = false`, старые прогнозы на месте, запись `ROUND_POSTPONE`; `PUT .../matches` — 200; изменение прогноза — 200 (одна запись на пару); `tRunR1` — 409 `ROUND_NOT_EDITABLE`. Перенос с `lockAt` позже `startsAt` не отменённого матча — 422 `LOCK_AFTER_KICKOFF`.

### BE-25. Override в `SETTLED`-раунде (SPEC §9 п.4)
- [ ] **Шаги (а):** после `seed` override `matches.r1m1` (раунд `tRunR1` — последний рассчитанный в `tRunning`) на `winner = AWAY`.
- [ ] **Приёмка (а):** 200; раунд 1 пересчитан: оба выбыли в нём (`A = 0`), `skillScore` нет — равный тайбрейк → `p1` и `p2` — `WINNER`, `tRunning` — `FINISHED`; одна запись `MATCH_OVERRIDE` с `resettledRoundId`. Повторный тот же override — без изменений, вторая выплата не создаётся.
- [ ] **Шаги (б):** override матча `rounds.tFinR1` (турнир `FINISHED`); после расчёта `tRunR2` с двумя выжившими — override матча `tRunR1` (уже не последний рассчитанный); override матча `tRunR2` со `status = SCHEDULED`; `cancel` обоих матчей рассчитанного `tRunR2`.
- [ ] **Приёмка (б):** 409 `ROUND_RESETTLE_FORBIDDEN` во всех случаях (для `cancel` — на последнем не отменённом матче), данные не изменились.
- [ ] **Приёмка (unit):** «воскрешение» `ELIMINATED → ALIVE` при пересчёте; участие с причиной `BAN` и участия забаненных не меняются.

### BE-26. Бан участника турнира (SPEC §9 п.7)
- [ ] **Шаги:** после `seed` админ банит `p1` (`ALIVE` в `tRunning`, текущий раунд `tRunR2`); затем разбанивает; `p1` пытается сделать прогноз в `tRunR2`; `p2` угадывает `tRunR2`, раунд рассчитывается.
- [ ] **Приёмка:** после бана `p1` — `ELIMINATED`, `eliminatedInRound = 2`, `eliminationReason = BAN`; ровно одна запись `USER_BAN` с `meta.eliminatedEntryIds`; турнир не завершился сам; после разбана участие остаётся `ELIMINATED`, прогноз — 422 `ENTRY_ELIMINATED`; после расчёта `p2` — единственный `WINNER`, `p1` в кандидаты не попадает; в лидерборде `p1` — `ELIMINATED`.

### BE-27. Статусы провайдера (SPEC §9 п.8)
- [ ] **Шаги:** на свежем `seed` для `fake-1` (`startsAt = now+1d`) задать у fake-провайдера и вызвать `sync`: (а) `POSTPONED` со `startsAt = now+1d+47h`; затем `POSTPONED` со `startsAt = now+1d+49h`; (б) `SUSPENDED` со `startsAt = null`; (в) по очереди `CANCELLED`, `ABANDONED`, `AWARDED` без результата; (г) включить `fake-1` в раунд `tOpen` и задать `POSTPONED` со `startsAt` раньше `lockAt` раунда; (д) после `CANCELLED` вернуть у провайдера `SCHEDULED`, `sync`, затем override админом на `SCHEDULED`.
- [ ] **Приёмка:** (а) +47 ч — `SCHEDULED`, `startsAt` обновлён, `originalStartsAt = now+1d`; затем +49 ч от исходного — `CANCELLED`; (б) — `CANCELLED`; (в) — `CANCELLED`, никто не выбыл, `overriddenAt = null`; (г) — матч `SCHEDULED` с новым временем, раунд `needsAdminDecision = true`; (д) — `sync` матч не меняет (`skippedLocked ≥ 1`), после override — `SCHEDULED`. Маппинг и граница 48 ч покрыты unit-тестом.

### BE-28. Ник и лидерборд (SPEC §9 п.10)
- [ ] **Шаги:** после `seed` открыть `GET /api/tournaments/:tRunning/leaderboard`; за `p2` `PATCH /api/me` с `displayName` `"ab"`, 25 символов, `"Night Owl"`, `"<b>x</b>"`, `"seedalpha"` (занят `p1` в другом регистре), `"Night_Owl"`; снова лидерборд; за `p2` `"NIGHT_owl"`; `PATCH` с `displayName: null`.
- [ ] **Приёмка:** `p1` — `publicName = "SeedAlpha"`, `p2` — `Player-` + первые 6 символов id; `"ab"`, 25 символов, пробел, HTML — 400 `VALIDATION_ERROR`; `"seedalpha"` — 409 `DISPLAY_NAME_TAKEN`; `"Night_Owl"` — 200 и виден в лидерборде; `"NIGHT_owl"` (свой ник в другом регистре) — 200; `null` возвращает `Player-…`; в ответах нет `email`, `name`, `image`. Глобального лидерборда нет (нет эндпоинта).

### BE-29. Telegram Login и Auth (unit + API)
- [ ] **Шаги:** в Vitest вызвать `authorize` Telegram-провайдера с корректно подписанными данными, с изменённым полем, с `auth_date` старше 24 ч (по `Clock`); дважды войти одним Telegram id.
- [ ] **Приёмка:** корректные — вход, создан `User` без email и `Account` `provider = "telegram"`; подмена и устаревшие — отказ; повторный вход — тот же `User`, второй `Account` не создан. Регистрация по трекинг-cookie увеличивает `registrations` ровно на 1 для всех провайдеров.

### BE-30. Автоматический старт турнира при закрытии приёма
- [ ] **Шаги:** после `seed` сдвинуть `Clock` на `now + 4h + 1s` (`lockAt` `tBasketR1`).
- [ ] **Приёмка:** `tBasketR1` — `LOCKED`, `tOpenBasket` — `RUNNING`; `join` в `tOpenBasket` — 409 `TOURNAMENT_NOT_OPEN`; `tOpen` остаётся `OPEN`.

### BE-31. Импорт матчей: сбой провайдера
- [ ] **Шаги:** в Vitest вызвать `POST /api/admin/matches/import` с провайдером-заглушкой, который бросает `ProviderError` (HTTP не-2xx / ошибки в теле); отдельно — без зарегистрированного провайдера (production без `API_SPORTS_KEY`); на preview — импорт с `to < from`.
- [ ] **Приёмка:** 502 `{ error: { code: "PROVIDER_ERROR" } }` без деталей провайдера, матчи и журнал не изменились; без провайдера — 404 `NOT_FOUND`; `to < from` — 400 `VALIDATION_ERROR`.

### BE-32. Серверное время `X-Server-Now` (GGG-30)
- [ ] **Шаги:** на preview после `seed` (`Clock` = `2027-03-10T12:00:00Z`) вызвать игроком `GET /api/tournaments`, `GET /api/tournaments/:tRunning`, `GET /api/tournaments/:tRunning/me`, `GET /api/me`, ответ с ошибкой (`GET /api/tournaments/:tDraft` — 404) и админом `GET /api/admin/dashboard`; затем `POST /api/staging/simulator/clock` `{ "shiftSeconds": 3600 }` и повторить `GET /api/tournaments`; затем `clock/reset`. В Vitest — `api()` с подменённым `Clock`.
- [ ] **Приёмка:** в каждом ответе есть `X-Server-Now`, проходит `serverNowHeaderSchema`; после `seed` значение в пределах `2027-03-10T12:00:00Z … +60 c` (реальное время прохода теста), после сдвига — на ~3600 c больше прежнего, после `reset` — в пределах ±60 c от реального времени; в 404 заголовок тоже есть; тела ответов без новых полей. В Vitest значение заголовка точно равно `Clock.now().toISOString()`.

## Match Center (GGG-117, SPEC §10, `API_CONTRACT.md` §6 «Match Center», §7, §8)
Все сценарии — на preview (fake-провайдер), админом, после свежего `seed` (`Clock` = `2027-03-10T12:00:00Z`), если не указано иное. Ключи `competitions.*` — из `seed.ids`; фикстуры fake-провайдера — таблица «Fake-провайдер после `seed`» в контракте §7.

### BE-33. Каталог и «Отслеживать»
- [ ] **Шаги:** `GET /api/admin/competitions`; `GET /api/admin/competitions/catalog?sport=FOOTBALL`; то же с `name=ab` и без `sport`; `POST /api/admin/competitions/track` `{ sport: "FOOTBALL", externalId: "fake-cup2" }` дважды; track с `externalId: "nope"`; `POST /api/admin/competitions/:epl/untrack` дважды, затем track `fake-epl`; `PATCH /api/admin/competitions/:epl` с `currentSeason: "2027"` и `"27/28"`; игроком (`login-as` `p1`) и анонимом — `GET /api/admin/competitions`, `POST /api/admin/competitions/track`, `POST /api/admin/matches/bulk`, `POST /api/admin/matches/:fake1/resync`, `POST /api/admin/rounds/:tOpenR1/matches/add`, `GET /api/admin/provider/usage`, `PUT /api/staging/simulator/provider/usage`, `POST /api/staging/simulator/provider/import-tracked`.
- [ ] **Приёмка:** список — `epl`, `ucl`, `nba` с `isTracked = true`; каталог содержит `fake-epl`, `fake-ucl`, `fake-cup2` (у `fake-epl` — `competitionId` = `competitions.epl`, у `fake-cup2` — `null`), `fake-nba` нет (другой спорт); `name=ab` и без `sport` — 400 `VALIDATION_ERROR`; первый track — 200, создан `Competition` `CUP`, `isTracked = true`, `currentSeason = "2026"`, одна запись `COMPETITION_TRACK` (`meta.created = true`); второй — 200 без новой записи; `nope` — 404 `NOT_FOUND`; untrack — `isTracked = false`, одна запись `COMPETITION_UNTRACK` на два вызова, матчи `epl` не удалены; повторный track `epl` — без запроса к провайдеру (`ProviderUsage` не вырос); `"2027"` — 200 и `COMPETITION_UPDATE`, `"27/28"` — 400; на каждый из перечисленных путей игрок — 403 `FORBIDDEN`, аноним — 401 `UNAUTHENTICATED`, данные, счётчик квоты и журнал не изменились.

### BE-34. Автоподтягивание и «Синхронизировать сейчас»
- [ ] **Шаги:** `POST /api/staging/simulator/provider/import-tracked`; `GET /api/admin/competitions`; повторить `import-tracked`; затем track `fake-cup2` и `POST /api/admin/competitions/:cup2/sync` дважды; открыть `GET /api/admin/matches?competitionId=<epl>`.
- [ ] **Приёмка:** первый импорт — `created = 4` (`fake-epl-2`, `fake-epl-3`, `fake-ucl-1`, `fake-nba-1`), `fake-epl-old` (−10 д) и `fake-epl-far` (+40 д) не созданы, `fake-cup2-1` не создан (не отслеживается); у созданных матчей заполнены `competition`, `season`, `stage` (`fake-ucl-1` — `"Quarter-finals"`, `venue = "Seed Dome"`); `counts` `epl` = `past 1 / upcoming 2`, `ucl` и `nba` = `0 / 1`; `lastSyncedAt` = время `Clock`; записей `AdminAuditLog` импорт не дал, у каждого созданного матча одна запись `MatchSyncLog` `CREATED` с `trigger = SIMULATOR`. Повтор — все счётчики 0, новых матчей и записей `MatchSyncLog` нет. Первый `sync` `cup2` — `created = 1`, одна запись `COMPETITION_SYNC` с `meta.matchIds`; второй — `created = updated = 0`, записи нет. Дублей по `provider + externalId` нет.
- [ ] **Unit (Vitest):** окно `[now − 7 д, now + 30 д]` считается от `Clock` (границы включительно); `syncFixtures` пишет `MatchSyncLog` только при `created`/`updated`; изменение только снимка `provider*` не даёт `updated`.

### BE-35. Синк не трогает override; снимок провайдера; расхождение
- [ ] **Шаги:** после `import-tracked` админ делает override `fake-ucl-1` (`status = FINISHED`, `winner = AWAY`, `0-1`); у провайдера задать `fake-ucl-1` `FINISHED`, `winner = HOME`, `2-0` (с прежними `competitionExternalId`, `season`, `stage`; матч в окне синка известных матчей `now+5d`); `POST .../provider/sync`; открыть карточку `GET /api/admin/matches/:id`, `GET /api/admin/matches?attention=true`, `GET /api/admin/matches/attention/summary`.
- [ ] **Приёмка:** матч остался `AWAY 0-1` (`skippedOverridden ≥ 1`); в карточке `providerSnapshot` = `FINISHED / HOME / 2-0`; матч в очереди с причиной `PROVIDER_MISMATCH`, `byReason.PROVIDER_MISMATCH ≥ 1`; `MatchSyncLog` для этого обновления не появился, `overriddenAt` не изменился.

### BE-36. Квота провайдера
- [ ] **Шаги:** `GET /api/admin/provider/usage`; `PUT /api/staging/simulator/provider/usage` `{ provider: "fake", requests: 80 }`; `POST /api/admin/competitions/:epl/sync`; `GET .../catalog?sport=FOOTBALL`; `POST /api/admin/matches/:fake1/resync`; `POST /api/admin/matches/import`; `POST .../provider/sync`; затем `requests: 100` и снова `provider/sync`; `GET /api/admin/provider/usage`.
- [ ] **Приёмка:** usage — элемент `fake` за сегодня, `budget = 100`, `reserve = 20` (дефолты конфига на preview). При `80`: sync соревнования, каталог, resync, импорт — 429 `PROVIDER_QUOTA_EXHAUSTED`, матчи и журнал не изменились, у `epl` `lastSyncError = "PROVIDER_QUOTA_EXHAUSTED"`; `provider/sync` (синк живых матчей) — 200, `requests` вырос; при `100` — `provider/sync` 200 с `quotaExhausted = true`, ничего не изменено; usage — `exhausted = true`, `reserveOnly = true`.
- [ ] **Unit (Vitest):** атомарный инкремент не превышает лимит при параллельных запросах; граница `budget − reserve` для обычных операций и `budget` для живого синка; `remainingReported = 0` = исчерпано; `API_SPORTS_QUOTA_RESERVE >= API_SPORTS_DAILY_BUDGET` — `loadConfig` бросает ошибку.

### BE-37. Список матчей: фильтры, вид по дням, пагинация
- [ ] **Шаги:** после `import-tracked` вызвать `GET /api/admin/matches` с: `period=past|today|future`; `competitionId=<ucl>`; `competitionId=none`; `stage=Quarter-finals`; `team=` — `home` матча `fake-ucl-1` (из его карточки) в нижнем регистре; `q=champions`; `assignment=inRound` и `free`; `status=FINISHED`; `date=2027-03-10`; `date` + `period` вместе; `limit=2` с переходом по `nextCursor`; `GET /api/admin/matches/days?from=2027-03-01&to=2027-04-30` и с диапазоном 63 дня.
- [ ] **Приёмка:** `period` делит матчи по UTC-суткам `Clock` без пересечений (`today` — `pendingToday`, `liveToday`, `cancelledToday`, `r2m1`, `r2m2`, `basket1`); `competitionId=<ucl>` и `stage=Quarter-finals` — только `fake-ucl-1`; `none` — матчи без соревнования; `team` находит `fake-ucl-1` без учёта регистра; `q=champions` находит `fake-ucl-1` по названию соревнования; `inRound`/`free` не пересекаются и в сумме дают всё; `date` + `period` — 400; пагинация без дублей и пропусков; `days` — только дни с матчами, `total` дня = числу матчей `?date=` этого дня; 63 дня — 400. В элементах есть `competition`, `round` (с `tournamentName`), `predictionsCount`, `attentionReasons`; нет PII игроков.

### BE-38. Карточка матча
- [ ] **Шаги:** после `seed` открыть `GET /api/admin/matches/:r2m1` (в `tRunR2`, `p1`/`p2` сделали прогнозы через `login-as`), затем `reschedule` этого матча на `now+4h` и `cancel`; открыть карточку `fake-epl-2` после `import-tracked`; карточку несуществующего id.
- [ ] **Приёмка:** `r2m1`: `usage.round` = `tRunR2`, `usage.tournament` = `tRunning`; `predictions.total = 2` и распределение по `HOME/DRAW/AWAY` совпадает с прогнозами; `history` — записи `ADMIN` (`MATCH_RESCHEDULE`, `MATCH_CANCEL` с `actor`), новые сверху; `fake-epl-2`: `providerSnapshot` заполнен, в `history` запись `SYNC` `CREATED`; нет id/имён/email игроков; несуществующий — 404.

### BE-39. Перенести время
- [ ] **Шаги:** после `seed`: `reschedule` `matches.pendingToday` (MANUAL, без раунда) на `now+2h`, затем ещё раз на `now+3h` и повтор `now+3h`; `reschedule` `matches.fake1` (API) на `now+2d`, затем `provider/sync` с провайдерским `startsAt = now+1d`; `reschedule` `r2m1` (`tRunR2`, `lockAt = now+2h`) на `now+1h`, затем на `now+5h`; `reschedule` `matches.liveToday` (`LIVE`); `matches.r1m1` (`FINISHED`, раунд `tRunR1` `SETTLED`).
- [ ] **Приёмка:** `pendingToday` — `startsAt` обновлён, `originalStartsAt` = исходное `now−1h` и после второго переноса не меняется; повтор того же времени — 200 без новой записи; по одной записи `MATCH_RESCHEDULE` на каждый реальный перенос (`meta.oldStartsAt/newStartsAt`), у MANUAL `overriddenAt = null`; `fake1` — `overriddenBy/At` заполнены, `meta.overridden = true`, синк время не вернул (`skippedOverridden ≥ 1`); `r2m1` на `now+1h` — 422 `LOCK_AFTER_KICKOFF`, на `now+5h` — 200; `liveToday` и `r1m1` — 409 `MATCH_NOT_RESCHEDULABLE` (статус проверяется раньше раунда, контракт «Перенести время» п.2).
- [ ] **Unit/API (Vitest):** `SCHEDULED`-матч в `SETTLED`-раунде (или в раунде `FINISHED`-турнира) — 409 `ROUND_NOT_EDITABLE`, матч не изменён; `originalStartsAt` ставится только при первом переносе.

### BE-40. Resync с провайдера
- [ ] **Шаги:** после `seed`: у провайдера `fake-1` → `LIVE`; `POST /api/admin/matches/:fake1/resync`; повтор; `resync` `matches.pendingToday` (MANUAL); override `fake1` (`FINISHED`, `AWAY`), затем `resync` без `releaseOverride` и с `releaseOverride: true` (провайдер — `LIVE`).
- [ ] **Приёмка:** первый resync — `outcome = updated`, `status = LIVE`, одна запись `MATCH_RESYNC` (`meta.changes.status`), `MatchSyncLog` `UPDATED` с `trigger = MATCH_RESYNC`; повтор — `unchanged`, без записей; MANUAL — 422 `MATCH_NOT_FROM_PROVIDER`; после override без release — `skippedOverridden`, матч не изменился; с release — `overriddenAt = null`, `status = LIVE`, `meta.releasedOverride = true`.
- [ ] **Unit/API (Vitest):** матч провайдера с override в `SETTLED`-раунде (или `FINISHED`-турнире), `releaseOverride: true` — 409 `ROUND_NOT_EDITABLE`, override на месте; release `CANCELLED`-матча применяет снимок провайдера; `outcome = missing`, когда провайдер не вернул матч.

### BE-41. Массовые действия
- [ ] **Шаги:** после `seed` `POST /api/admin/matches/bulk`: (а) `cancel` для `[pendingToday, pendingYesterday, cancelledToday, <несуществующий id>]`; (б) `reschedule` `shiftMinutes: 60` для `[basket1, liveToday]`; (в) `reschedule` без `startsAt`/`shiftMinutes`, с обоими сразу, 51 id, `releaseOverride` при `cancel`; (г) `resync` для `[fake1, pendingToday]`.
- [ ] **Приёмка:** (а) 200, `results` в исходном порядке: два `ok: true` (`changed`), `cancelledToday` — `ok: true` `unchanged`, несуществующий — `ok: false` `NOT_FOUND`; ровно 2 записи `MATCH_CANCEL` с одинаковым `meta.bulkId`; (б) `basket1` сдвинут на +60 мин (`tOpenBasket` раунд `lockAt = now+4h` — допустимо), `liveToday` — `ok: false` `MATCH_NOT_RESCHEDULABLE`, одна запись `MATCH_RESCHEDULE`; (в) 400 `VALIDATION_ERROR`, ничего не изменено; (г) `fake1` — `ok: true`, `pendingToday` — `ok: false` `MATCH_NOT_FROM_PROVIDER`. Cancel матча `SETTLED`-раунда в пакете подчиняется BE-25 (unit).

### BE-42. Очередь «Требует внимания»
- [ ] **Шаги:** после `seed` `GET /api/admin/matches/attention/summary` и `?attention=true`; сдвинуть `Clock` на `+3h` (`shiftSeconds: 10800`) и повторить; на свежем `seed` задать у провайдера `fake-1` `POSTPONED` со `startsAt = now+1d+47h` (с `competitionExternalId: "fake-epl"`, `season: "2026"`) и вызвать `provider/sync`; отменить `r2m1` (`tRunR2`, турнир `RUNNING`), затем `r2m2`; override `pendingYesterday` (`FINISHED`, `HOME`).
- [ ] **Приёмка:** сразу после `seed`: `pendingYesterday` — `RESULT_OVERDUE` (`startsAt = now−20h`), `pendingToday` (−1 ч) и `liveToday` (−30 мин) — **нет** (порог 180 мин); после сдвига на +3 ч — `pendingToday` и `liveToday` тоже `RESULT_OVERDUE`; `fake1` с `POSTPONED` — `PROVIDER_POSTPONED` (матч `SCHEDULED`, новое время); отменённый `r2m1` — `CANCELLED_IN_ACTIVE_ROUND`; после отмены `r2m2` раунд `tRunR2` получает `needsAdminDecision = true` — у обоих матчей добавляется `ROUND_NEEDS_DECISION`; после override `pendingYesterday` (`FINISHED`) причина исчезает. `summary.total` = числу матчей в `?attention=true`.
- [ ] **Unit (Vitest):** каждая причина и граница `ATTENTION_RESULT_OVERDUE_MINUTES` (ровно 180 мин — в очереди); `PROVIDER_MISMATCH` для `FINISHED`/`CANCELLED`/`ABANDONED`/`AWARDED` без результата и отсутствие причины при совпадении.

### BE-43. Конструктор раунда и «Добавить в раунд»
- [ ] **Шаги:** после `seed` и `import-tracked`: `POST /api/admin/tournaments/:tOpen/rounds` `{ matchIds: [fake-epl-3, fake-ucl-1] }` (без `index`/`lockAt`); то же с `matchIds: [fake-nba-1]` (BASKETBALL, свободный); с `matchIds: [r2m1]` (в чужом раунде); с `lockAt` в прошлом; с 6 матчами; `POST /api/admin/rounds/:tOpenR1/matches/add` с `[fake1]` (`startsAt = now+1d` = `lockAt` раунда — допустимо), повтор того же; затем `add` в `tOpenR1` 4 других id (`pendingToday`, `pendingYesterday`, `liveToday`, `cancelledToday` — в раунде стало бы 6); `add` в `tRunR1` (`SETTLED`).
- [ ] **Приёмка:** первый — 200, раунд `index = 2`, `lockAt` = `startsAt` `fake-ucl-1` (самый ранний), оба матча в раунде, одна запись `ROUND_CREATE` с `meta.matchIds`; `fake-nba-1` — 422 `SPORT_MISMATCH`; `r2m1` — 409 `MATCH_IN_OTHER_ROUND`; прошлое — 422 `LOCK_IN_PAST`; 6 матчей — 400 `VALIDATION_ERROR`; во всех ошибках раунд **не создан**. `add` `fake1` — 200, состав `tOpenR1` = прежний матч + `fake1`, одна запись `ROUND_MATCHES_SET` (`before`/`after`); повтор — 200 без записи; 4 других id — 422 `ROUND_MATCH_LIMIT` (лимит проверяется первым), состав не изменился; `SETTLED` — 409 `ROUND_NOT_EDITABLE`.

### BE-44. Набор соревнований по умолчанию (unit + preview)
- [ ] **Шаги:** в Vitest дважды выполнить bootstrap `DEFAULT_COMPETITIONS` для API-Sports и для fake; между вызовами поставить одному `isTracked = false`. На preview: перезапуск воркера после `untrack` `competitions.ucl`.
- [ ] **Приёмка:** создано ровно 10 строк API-Sports (8 футбол, 2 баскетбол) с `isTracked = true`; второй вызов ничего не меняет, `isTracked = false` сохраняется; bootstrap не делает запросов к провайдеру. На preview `ucl` остаётся `isTracked = false`.

## Главная v2: публичные данные (GGG-148, `API_CONTRACT.md` §4.1)

### BE-45. Публичные эндпоинты главной после `seed`
- [ ] **Шаги:** `seed`; **без cookie сессии** вызвать `GET /api/public/matches/upcoming`, `/api/public/matches/results`, `/api/public/next-deadline`, `/api/public/stats`, `/api/public/leaderboard/top`; повторить с сессией игрока (`login-as` `p1`) и админа; `upcoming?limit=1`, `results?limit=25`, `upcoming?cursor=x`, `stats?foo=1`.
- [ ] **Приёмка:** все пять — 200 без сессии, ответы с сессией игрока и админа **совпадают** с гостевыми; значения — ровно как «Ожидаемые значения сразу после `seed`» в §4.1 (4 матча в `upcoming`; 3 в `results` строго в порядке `r1m2`, `r1m1`, матч `tFinR1` — равный `startsAt` → `id` ↓; `next-deadline` = `tRunR2`; `stats` `8 / 2 / 3 / "250.00" / "0.00"`; топ `tRunning` из 2 строк строго в порядке `SeedAlpha`, `Player-…` (`p2`), обе `position = 1` — тайбрейк §4 `Entry.createdAt` ↑, `Entry.id` ↑). Повтор `seed` + запросы дают **тот же** порядок (детерминирован). `limit=1` — только `r2m1` (`id` ↑ при равном `startsAt`); `limit=25`, `cursor`, `foo` — 400 `VALIDATION_ERROR`. Каждый ответ проходит Zod-схему `packages/shared` (`public*ResponseSchema`, все `.strict()`, в т.ч. вложенные `tournament`/`round` — лишнее поле = провал); ни в одном теле нет ключей `email`, `walletAddress`, `lastIp`, `deviceHash`, `userId`, `name`, `image`, `provider`, `externalId`, `overriddenBy` и данных турнира `tDraft`.

### BE-46. Результаты: число игроков и выбывших на матче
- [ ] **Шаги:** `seed`; `login-as` `p1` → `PUT /api/rounds/:tRunR2/predictions` `r2m1 HOME`, `r2m2 HOME`; `login-as` `p2` → `r2m1 HOME`, `r2m2 AWAY`; сдвинуть `Clock` на `+2h30m` (`shiftSeconds: 9000`, раунд `LOCKED`); simulator `matches/:r2m1/result` `FINISHED HOME 1-0` → `GET /api/public/matches/results`; затем `r2m2` `FINISHED HOME 2-1`, `rounds/:tRunR2/settle` → снова `results`, `stats`, `next-deadline`, `leaderboard/top`.
- [ ] **Приёмка:** после результата `r2m1` (раунд `LOCKED`) — `r2m1` первый в `results`, `playersCount = 2`, `eliminatedCount = null`. После расчёта: `r2m2` — `playersCount = 2`, `eliminatedCount = 1` (`p2`); `r2m1` — `playersCount = 2`, `eliminatedCount = 0`; `p1` — `WINNER`, `tRunning` — `FINISHED`. `stats`: `alivePlayers = 0`, `activeTournaments = 2`, `prizePool = "200.00"`, `featuredTournamentId` = `tOpenBasket`; `next-deadline` = `tBasketR1` (`lockAt = исходное now+4h`); `leaderboard/top` — турнир `tOpenBasket`, `items = []`; `tournaments/running` — `{ "items": [] }` (пустое состояние, 200). Данные обновились **сразу** (эндпоинты симулятора чистят кеш). В `results` матч `tFinR1` — `eliminatedCount = 0` (`p7`/`p8` ошиблись, но они `WINNER`, правило `A = 0`).
- [ ] **Unit (Vitest):** `eliminatedCount` — нет прогноза / неверный / верный, участие с ошибками в двух матчах учитывается в обоих, `BAN` не считается, проигравший тайбрейк с верным прогнозом не считается, `A = 0` → 0, раунд не `SETTLED` → `null`; выбор витринного турнира (3 ветки + `null`).

### BE-47. Кеш и серверное время публичных эндпоинтов
- [ ] **Шаги:** `seed`; дважды подряд `GET /api/public/next-deadline` и `/api/public/stats`; админом `PATCH /api/admin/tournaments/:tOpen` `prizePool = "150.00"` и сразу `stats`; через 61 с — снова `stats`. Затем `clock` `shiftSeconds: 7201` и сразу `next-deadline`.
- [ ] **Приёмка:** у всех ответов `Cache-Control: no-store` и свежий `X-Server-Now` (= время симулятора, у повторного ответа — не раньше первого). Сразу после правки админом `prizePool` может быть прежним (`"250.00"`), через 61 с — `"300.00"`. После сдвига на `+2h0m1s` `next-deadline` — уже не `tRunR2` (его `lockAt` прошёл), а `tBasketR1`; отдать раунд с `lockAt <= now` эндпоинт не может ни из кеша, ни без него. То же для `GET /api/public/tournaments/running` (запросить до и сразу после сдвига): после сдвига `tRunning` в списке с `nextLockAt = null`, а не с прошедшим `lockAt`.

### BE-48. Публичный список `RUNNING`-турниров (GGG-162, §4.1)
- [ ] **Шаги:** `seed`; **без cookie сессии** `GET /api/public/tournaments/running`; то же с сессией `p1` (`login-as`) и админа; `?limit=12`, `?limit=13`, `?limit=0`, `?status=OPEN`, `?cursor=x`. Админом `POST /api/admin/tournaments/:tOpen/status` `{ "status": "RUNNING" }`, затем simulator `clock` `shiftSeconds: 1` (эндпоинты симулятора чистят кеш §4.1; админ-мутации — нет) и снова `running`. Отдельно: `GET /api/tournaments` без сессии.
- [ ] **Приёмка:** без сессии — 200, тело = «Ожидаемые значения сразу после `seed`» §4.1: ровно 1 элемент `tRunning` (`status = "RUNNING"`, `startAt = now−2d`, `prizePool = "50.00"`, `asset = "USDT"`, `aliveCount = 2`, `totalCount = 2`, `nextLockAt = now+2h`); `tDraft`, `tOpen`, `tOpenBasket`, `tFinished` отсутствуют. Ответы с сессией игрока и админа **совпадают** с гостевым. `limit=12` — 200; `13`, `0`, `status`, `cursor` — 400 `VALIDATION_ERROR`. После перевода `tOpen` в `RUNNING` — 2 элемента в порядке `tRunning` (`nextLockAt = now+2h`), затем `tOpen` (`nextLockAt` = `lockAt` `tOpenR1` = исходное `now+1d`) — порядок `nextLockAt` ↑. Тело проходит `publicRunningTournamentsResponseSchema` (`.strict()`); нет ключей `email`, `walletAddress`, `userId`, `name`, `image`, `rounds`, `winners`, `prizePerWinner`, `endAt`. `Cache-Control: no-store`, есть `X-Server-Now`. `GET /api/tournaments` без сессии — по-прежнему 401 `UNAUTHENTICATED` (§2 не изменён). Пустое состояние — BE-46 (после расчёта `tRunR2` → `{ "items": [] }`).

## Live, сетка, мастер турнира и прогресс (GGG-164, SPEC §11, `API_CONTRACT.md` §2.1, §6 «Мастер турнира и прогресс раундов», §7, §8)
Время — только симулятор (`clock`), данные провайдера — только `FakeSportsProvider` (`provider/fixtures`, `provider/sync`). Ожидаемые значения после `seed` — `API_CONTRACT.md` §7 «Ожидаемо сразу после `seed` для сетки…».

### BE-49. Сетка турнира: снимок, мои исходы, без PII
- [ ] **Шаги:** `seed`; `GET /api/tournaments/{tRunning}/grid` без сессии, с сессией `p1` и `p3` (не участник); то же по `slug`; `GET` для `tDraft` и несуществующего id. Затем `p1` ставит прогноз `DRAW` на `r2m1` и `HOME` на `r2m2`, `p2` прогнозов не ставит; симулятор: `clock` `+2h1m`, тик; `matches/{r2m1}/result` `FINISHED` `DRAW` `1-1`; `matches/{r2m2}/result` `CANCELLED`; `rounds/{tRunR2}/settle`; снова `grid` от `p1`, `p2`.
- [ ] **Приёмка:** после `seed` — ровно значения §7. `p3` — `my = null`. `tDraft`/нет id — 404 `NOT_FOUND`. В теле нет `email`, `userId`, `entryId`, `walletAddress`, `provider*`, `externalId`, `overridden*` (проверка `tournamentGridResponseSchema.strict()` и поиском по JSON). `Cache-Control: no-store`; `serverNow` = `X-Server-Now`. После шагов: `tRunR2` `phase = SETTLED`; `r2m1` `winner = DRAW`, `1-1`; `r2m2` `status = CANCELLED`, счёт `null`; у `p1` исход `r2m1` = `CORRECT`, `r2m2` = `VOID`, `result = WON`, `my.status = WINNER`; у `p2` `r2m1` = `MISSED`, `r2m2` = `VOID`, `result = ELIMINATED`; `eliminatedCount = 1`, `survivedCount = 1`; турнир `FINISHED`, `winners = [{ publicName: "SeedAlpha" }]`. Unit (Vitest): `computeRoundPhase`, `computeHoldReason`, `arePicksOpen`, `arePicksRevealed`, `computeMyRoundResult`, `computeMyMatchOutcome` — все ветки таблиц SPEC §11.2 п.3–5.

### BE-50. Пики других игроков скрыты до `lockAt`
- [ ] **Шаги:** `seed`; `p1` ставит `HOME` на `r2m1`, `p2` — `AWAY`; гостем `grid` и `GET .../rounds/{tRunR2}/picks`; `clock` на `lockAt − 1s` → снова; `clock` `+2s` (до тика воркера и после) → снова; админ переносит `tRunR2` (`postpone`, `lockAt = now+1h`) → снова; `GET .../rounds/{tRunR1}/picks?limit=1` и по `nextCursor`; `picks` для раунда другого турнира.
- [ ] **Приёмка:** до `lockAt` (в т.ч. за 1 с): у `r2m1` `picks = { revealed: false, total: 2, HOME: null, DRAW: null, AWAY: null }`, `picks`-эндпоинт — 200, `revealed = false`, `items = []`, `revealAt = lockAt`; ни в одном ответе и событии SSE нет распределения 1/X/2. После `lockAt` — раскрыто **сразу**, не дожидаясь закрытия воркером: `HOME = 1`, `AWAY = 1`, 2 строки с `publicName` и выбором. После переноса — снова скрыто. Отдельно: раунд, ушедший на паузу при закрытии приёма (все матчи отменены), — пики снова скрыты (осознанно, SPEC §11.2 п.7). Пагинация: `limit=1` даёт 1 строку и курсор, вторая страница — вторую строку, затем `nextCursor = null`. Чужой раунд — 404.

### BE-51. Поток SSE: снимок, события, ping, закрытие
- [ ] **Шаги:** `seed`; открыть `GET /api/tournaments/{tRunning}/live` (curl `-N`) гостем и с сессией `p1`; затем: `provider/fixtures` + `provider/sync` меняют `r2m1` на `LIVE` `1-0`; `p3` вступает в `tOpen` (поток `tOpen`); `clock` `+2h1m` + тик; админ override `r2m2`; ждать 60 с; `live` для `tDraft`.
- [ ] **Приёмка:** заголовки `text/event-stream`, `no-store`, первая строка `retry: 3000`; первое событие — `snapshot` = тело `GET .../grid` того же пользователя. Синк → `event: match` с `r2m1` `LIVE` `1-0` не позже 5 с после ответа `provider/sync`; вступление → `event: tournament` с новым `totalCount`; закрытие приёма и override → `snapshot` с новой фазой; сдвиг часов → `snapshot` во всех открытых потоках. `ping` с `serverNow` каждые 15 ± 2 с. Каждое `data` проходит `LIVE_EVENT_DATA_SCHEMAS[event]`. Поток закрывается сервером ≤ 600 с; переподключение снова начинается со `snapshot`. `tDraft` — 404 JSON. 6-й одновременный поток с одного IP — 429 `TOO_MANY_STREAMS` (JSON, поток не открыт). Новый прогноз `p2` → событие `match` с `picks.total` +1, `HOME/DRAW/AWAY = null`. Сбой Redis (остановить на preview/локально) не ломает мутации (они 2xx), поток продолжает `ping`.

### BE-52. Готовность и проверяемая публикация
- [ ] **Шаги:** `seed`; `readiness` и `publish` для `tDraft` (нет раундов); в мастере создать раунд из `fake-epl-3` (после `import-tracked`) с `lockAt` = старт матча; `PATCH` `prizePool = 0`; `readiness`; `PATCH` `sport = BASKETBALL` → `readiness` → вернуть `FOOTBALL`; `clock` на позже `lockAt` → `readiness` → `clock/reset`; создать второй раунд с `lockAt` раньше первого; `publish`; повторный `publish`; `publish` от не-админа.
- [ ] **Приёмка:** без раундов — `NO_ROUNDS`, `publish` 409 `TOURNAMENT_NOT_READY` с `details.blockers`, статус остаётся `DRAFT`. Смена спорта — `ROUND_SPORT_MISMATCH` с `matchId`; часы позже `lockAt` — `ROUND_LOCK_IN_PAST` и `ROUND_MATCH_NOT_PREDICTABLE`. `prizePool = 0` — предупреждение `PRIZE_POOL_ZERO`, второй раунд — `ROUND_ORDER`; с одними предупреждениями `publish` — 200, турнир `OPEN`, в ответе `warnings`; аудит `TOURNAMENT_STATUS` `{ from: "DRAFT", to: "OPEN", via: "publish" }`. Повторный — 409 `INVALID_STATUS_TRANSITION`; не-админ — 403. Unit: каждая строка таблицы готовности.

### BE-53. Удаление раунда черновика
- [ ] **Шаги:** в `DRAFT`-турнире создать 3 раунда; `DELETE /api/admin/rounds/{r1}`; `GET .../rounds`; `DELETE` раунда `tOpenR1` (турнир `OPEN`) и несуществующего.
- [ ] **Приёмка:** 200, оставшиеся раунды `index = 1, 2` (без пропусков), матчи удалённого раунда — `roundId = null` (снова свободны в Match Center); аудит `ROUND_DELETE` с `reindexed`; удаление первого из 3 раундов не даёт 500 (сдвиг по одному, `index` ↑). Не-`DRAFT` — 409 `ROUND_NOT_EDITABLE`; нет раунда — 404.

### BE-54. Прогресс раундов и блокеры расчёта
- [ ] **Шаги:** `seed`; `GET /api/admin/tournaments/{tRunning}/progress`; `clock` `+2h1m` + тик; `clock` `+1h` (матчи начались, нет результата); `clock` `+3h` (порог `RESULT_OVERDUE`); `provider/fixtures` для матча с `postponed`; `matches/{r2m1}/result` `FINISHED`, `{r2m2}` `CANCELLED` до расчёта; отдельно: в турнире все матчи раунда `CANCELLED` + закрытие приёма; матч раунда перенесён раньше `lockAt` синком; `progress` для `tDraft` (с раундом, `lockAt` в прошлом), `tFinished` (+ добавить в него `PENDING`-раунд с будущим `lockAt` напрямую в БД/seed-фикстурой); `grid` `tFinished`; не-админом.
- [ ] **Приёмка:** после `seed` — значения §7. Далее по шагам блокеры `tRunR2`: `MATCH_NOT_STARTED` ×2 → `MATCH_IN_PROGRESS` → `MATCH_RESULT_OVERDUE` → `MATCH_PROVIDER_POSTPONED` (для того матча) → `SETTLE_PENDING` (до расчёта воркером) → пусто после `SETTLED`. Все отменены — `phase = ON_HOLD`, `holdReason = ALL_CANCELLED`, блокер `ON_HOLD_ALL_CANCELLED`; перенос раньше `lockAt` — `ON_HOLD_MATCH_MOVED`. `canFinish = false`, пока есть `LOCKED` без паузы. Распределение прогнозов админу видно и до `lockAt`. `tDraft` и `tFinished` — `rounds[].blockers = []` (нет ложного `LOCK_PENDING`); не рассчитанный раунд `tFinished` — `phase = CLOSED`, в `grid` `picksOpen = false`, `picksRevealed = true`, таймера нет. `tFinished` — `settlement`: `p7` (`walletSet = true`, `PENDING`), `p8` (`walletSet = false`, `payoutStatus = null`), `winnersWithoutWallet = 1`, `payoutsPaid = 0`; эндпоинт ничего не меняет (журнал аудита без записей). Не-админ — 403.

## Phase 2: очки, сезоны и антифрод (GGG-165, SPEC §12, `API_CONTRACT.md` §2.2, §6 «Очки, сезоны и антифрод», «Payouts Queue», §7, §8)
Все шаги — на preview после `POST /api/staging/simulator/seed` (`now = 2027-03-10T12:00:00Z`), ожидания после `seed` — `API_CONTRACT.md` §7. Журнал читается через `GET /api/me/points` (игрок) и `GET /api/admin/users/:id/points` (админ).

### BE-55. Идемпотентность начислений при расчёте раунда
- [ ] **Шаги:** за `p1` прогнозы в `tRunR2`: `r2m1` `HOME` + `skillScore = "2-1"`, `r2m2` `HOME`; за `p2`: `r2m1` `HOME`, `r2m2` `AWAY`. Часы `+2h1m`, результаты симулятором: `r2m1` `FINISHED` `HOME` `2-1`, `r2m2` `FINISHED` `HOME` `1-0`. `POST /api/staging/simulator/rounds/{tRunR2}/settle` **трижды** (и ещё раз сдвинуть часы на `+1m` — тик воркера).
- [ ] **Приёмка:** у `p1` новые записи ровно по одной: `ROUND_SURVIVED` +10 (`sourceId = tRunR2`), `EXACT_SKILL_SCORE` +5, `TOURNAMENT_WIN` +100 (`p1` — единственный `ALIVE` → `WINNER`); `balance = 125`; все `idempotencyKey` оканчиваются на `#1`; у `p2` новых записей нет. Повторные `settle` и тики записей не добавляют (число записей и баланс не меняются). Записи `seasonId = "2027-03"`, `createdAt` = время `Clock`. **Append-only в БД** (интеграционный тест Vitest на тестовой БД): `UPDATE` / `DELETE` / `TRUNCATE` `PointLedgerEntry` падают с SQLSTATE `LP001`; вставка с `amount = 0`, с `reason = ADMIN_ADJUSTMENT` без `actorId`, с `idempotencyKey`, не начинающимся с `awardKey#`, — нарушение CHECK; `seed` (с `SET LOCAL kiskis.ledger_maintenance = 'on'`) журнал очищает.

### BE-56. Пересчёт раунда по override: «воскрешение» и сторно
- [ ] **Шаги:** `p3`, `p4`, `p5` вступают в `tOpen` (`login-as`), прогнозы на матч `tOpenR1`: `p3` и `p4` — `HOME`, `p5` — `DRAW`. Часы `+1d+7h`, результат `HOME` `1-0`, расчёт. Затем админ `override` матча → `DRAW` `1-1` (раунд пересчитывается, SPEC §9 п.4).
- [ ] **Приёмка:** после расчёта: `p3`, `p4` — `ROUND_SURVIVED` +10 (`#1`), `p5` — ничего, турнир `RUNNING` (`A = 2`). После override: `p3`, `p4` — по записи −10 (`ROUND_SURVIVED:…#2`, `isCorrection = true`), баланс `p4` — 0, `p3` — 40 (seed-очки `2027-02`); `p5` — `ROUND_SURVIVED` +10 (`#1`) и `TOURNAMENT_WIN` +100 (`p5` — `WINNER`). Старые записи не изменились (тот же `id`, `amount`, `createdAt`). Повторный `settle` записей не добавляет.

### BE-57. Победа в турнире: делёж и «все выбыли»
- [ ] **Шаги:** в `tRunning` `p1` и `p2` оба выбирают `AWAY` на `r2m1` и `r2m2` без `skillScore`; результаты `HOME`/`HOME`; расчёт (`A = 0`, кандидаты `p1`, `p2`, тайбрейк равный → оба `WINNER`).
- [ ] **Приёмка:** у `p1` и `p2` — `TOURNAMENT_WIN` +100 каждому, `ROUND_SURVIVED` за `tRunR2` — **нет**; повтор расчёта — без новых записей. Unit-тесты `packages/shared/src/points.test.ts` и движка (сверка, повтор, пересчёт в обе стороны, нулевое правило) зелёные.

### BE-58. Границы сезона через симулятор времени
- [ ] **Шаги:** часы `{ "now": "2027-03-31T23:59:58Z" }`; `POST /api/admin/users/{p2}/points/adjust` `+7`; `POST /api/admin/seasons/2027-03/finalize`. Затем часы `{ "now": "2027-04-01T00:00:00Z" }`; `adjust` `+3` тому же `p2`; `GET /api/seasons`; лидерборды `2027-03` и `2027-04`; `finalize` `2027-03` и `2027-04`.
- [ ] **Приёмка:** первая запись `seasonId = "2027-03"`, вторая — `"2027-04"`; первый `finalize` — 409 `SEASON_NOT_ENDED`; после смены месяца `current.id = "2027-04"` (`ACTIVE`), `2027-03` — `ENDED`, затем `FINALIZED`; `finalize 2027-04` — 409 `SEASON_NOT_ENDED`. Очки `p2` в `2027-03` = 17, в `2027-04` = 3, баланс 20. Записи `2027-03` после смены месяца не меняются; после `finalize 2027-03` прямая вставка записи с `seasonId = "2027-03"` (интеграционный тест) отклоняется (SQLSTATE `LP002`), а расчёт, начатый с часами `23:59:59.9` и закоммиченный после `finalize`, не попадает в `2027-03` (unit/интеграционный тест advisory-lock: `finalize` ждёт писателя). `GET /api/seasons/2027-05/leaderboard` — 404, `…/2027-4/…` — 400. Unit-тест границы `23:59:59.999 → 00:00:00.000` (в т.ч. декабрь → январь) зелёный.

### BE-59. Месячный лидерборд: тайбрейк, бан, история, без PII
- [ ] **Шаги:** после `seed` — `GET /api/seasons/2027-03/leaderboard` без сессии и за `p1`; `GET …/2027-02/leaderboard`; админ банит `p7`, снова `…/2027-03/leaderboard`; разбан.
- [ ] **Приёмка:** порядок и значения — как в `API_CONTRACT.md` §7 (равные 100 у `p7`/`p8` и 10 у `p1`/`p2` разведены по «кто раньше набрал»; места уникальны); без сессии `isMe = false`, `me = null`; за `p1` строка `SeedAlpha` `isMe = true`, `me = { rank: 3, points: 10 }`. После бана `p7` исчезает, остальные сдвигаются на место вверх; после разбана возвращается с теми же очками. В ответах нет `email`, `User.id`, кошелька, IP, устройства. Лидерборд турнира (`/api/tournaments/:id/leaderboard`) не изменился.

### BE-60. Ручная корректировка очков и аудит
- [ ] **Шаги:** админ `POST /api/admin/users/{p1}/points/adjust` `{ amount: 15, note: "Bonus for bug report", requestId: R1 }` **дважды** с тем же `R1`; затем `{ amount: -100, …, requestId: R2 }`; затем `{ amount: -25, requestId: R3 }`; невалидные тела (`amount: 0`, `1.5`, `100001`, `note: "x"`, `requestId: "abc"`, лишнее поле); игрок вызывает эндпоинт.
- [ ] **Приёмка:** первый — 201, `balance = 25`; повтор `R1` — 200, та же запись, баланс 25, **одна** запись журнала и **одна** запись аудита `POINTS_ADJUST` (`entityType = User`, `meta: { ledgerEntryId, amount: 15, note, seasonId, balanceAfter: 25 }`, без PII); `-100` — 422 `POINTS_BALANCE_NEGATIVE`, ничего не записано; `-25` — 201, баланс 0; невалидные — 400 `VALIDATION_ERROR`; повтор `R1` с `amount: 16` (или другим `note`) — 409 `IDEMPOTENCY_CONFLICT`, ничего не записано; игрок — 403. В журнале админа видны `actor`, `note`, `idempotencyKey = "ADMIN_ADJUSTMENT:<p1>:<R1>#1"`; у игрока `reason = ADMIN_ADJUSTMENT`, `context = null`, текста причины нет.

### BE-61. Сигналы и кластеры аккаунтов
- [ ] **Шаги:** после `seed` — `GET /api/admin/antifraud/clusters`. Затем `p1` и `p2` делают любой авторизованный запрос с одинаковым `x-device-id: qa-device-0001`; `p7` и `p8` — с одинаковым `x-sim-client-ip: 198.51.100.10` (без `x-device-id`); `p6` указывает кошелёк, равный кошельку `p5` в другом регистре (EVM); админ делает запросы с теми же заголовками. Повторный запрос `p1` в течение часа. Публичный IP (> 20 аккаунтов) и окно IP 30 дней — **unit-тест** `buildClusters`.
- [ ] **Приёмка:** после `seed` — кластеры `{p3, p4}` (`DEVICE`) и `{p5, p6}` (`IP`); запросы QA без `x-sim-client-ip` IP-сигналов не создают. После запросов — новые кластеры `{p1, p2}` (`DEVICE`) и `{p7, p8}` (`IP`); админ ни в один кластер не попал; `p6` с кошельком `p5` — тот же кластер с двумя `links` (`IP`, `WALLET`); IP старше 30 дней и IP, общий у > 20 аккаунтов, не связывают (unit); запросы без `x-device-id` (только UA) кластер не создают. `lastSeenAt` сигнала при повторном запросе в течение 60 мин не меняется. **Fail-closed IP** (unit `clientIpForSignal` + API-тест с `APP_ENV=production`): `x-sim-client-ip` при `production`/`development`/незаданном `APP_ENV` игнорируется; `x-forwarded-for: evil, 198.51.100.7` при `TRUSTED_PROXY_HOPS = 1` → `198.51.100.7`; без заголовка или при `TRUSTED_PROXY_HOPS = 0` IP-сигнала нет. `GET /api/admin/users/{p1}/cluster` — этот кластер; у пользователя вне кластеров — `{ cluster: null }`. Игрок — 403; в `meta` аудита значений сигналов нет.

### BE-62. Удержание выплаты
- [ ] **Шаги:** (а) `p8` (WINNER `tFinished`, без кошелька) указывает кошелёк, **равный** кошельку `p7` → выплата `p8`; `mark-paid` выплаты `p8`. (б) `mark-paid` выплаты `p7` (после (а) `p7` в кластере, его выплата создана до кластера). (в) `release-hold` обеих с `note`; повторный `release-hold`; `mark-paid`. (д) **Гонка** (интеграционный тест Vitest на тестовой БД): параллельно `mark-paid` и `hold` (или `payout-hold-scan`) одной выплаты, 50 повторов. (г) Новый прогон `seed`: `POST /api/admin/payouts/{p7}/hold` `{ note }` дважды, `mark-paid`, `release-hold`, `mark-paid`; `hold` уже `PAID`-выплаты.
- [ ] **Приёмка:** (а) выплата `p8` создана сразу с `hold = { active: true, reason: "CLUSTER" }`, `mark-paid` — 409 `PAYOUT_ON_HOLD`, статус `PENDING`, `paidAt = null`. (б) первая попытка — 409 `PAYOUT_ON_HOLD`, выплата `p7` теперь на удержании `CLUSTER` (журнал админа не пишется). (в) `release-hold` — 200, `hold.active = false`, `releasedBy` = админ, аудит `PAYOUT_HOLD_RELEASE` (`meta.reason = CLUSTER`); повтор — 409 `PAYOUT_NOT_ON_HOLD`; `mark-paid` — 200 `PAID` (кластер остался, но удержание снято и автоматически не возвращается). (г) `hold` — 200, `reason = MANUAL`, аудит `PAYOUT_HOLD` **один** (повтор без записи); `mark-paid` — 409; после снятия — 200; `hold` `PAID`-выплаты — 409 `ALREADY_PAID`. (д) ни в одном повторе выплата не оказалась `PAID` и на удержании одновременно (ответ `mark-paid` — 200 только если удержание закоммитилось позже, иначе 409 `PAYOUT_ON_HOLD`); прямой `UPDATE` в `PAID` выплаты на удержании нарушает CHECK `Payout_paid_not_on_hold_check`. Ни один шаг не банит пользователей. Фильтр `GET /api/admin/payouts?onHold=true` показывает только удержанные. Игрок в `/api/me` видит только `PENDING`/`PAID`.

### BE-63. Итоги сезона и призы через Payouts Queue
- [ ] **Шаги:** после `seed` — `GET /api/admin/seasons/2027-02`; `POST /api/admin/seasons/2027-02/finalize` **дважды**; `GET /api/admin/payouts?kind=SEASON`; `p3` указывает кошелёк; `p6` забанить; `GET /api/admin/seasons/2027-02`.
- [ ] **Приёмка:** до итогов — рейтинг `p5`, `p3`, `p6` с `prize` 50/30/20, `clusterId` у всех трёх; первый `finalize` — 200, `SeasonPrize` 1 `p5` 50.00, 2 `p3` 30.00, 3 `p6` 20.00; выплата `SEASON` создана только у `p5` (`seasonId = "2027-02"`, `tournamentId = null`, `amount = 50.00`, `USDT`, **на удержании** `CLUSTER`); одна запись аудита `SEASON_FINALIZE` с `meta.prizes`; повтор — 409 `SEASON_ALREADY_FINALIZED`, без изменений. После указания кошелька `p3` — его выплата 30.00 создана (на удержании: `p3` в кластере с `p4`). Бан `p6` выплату не создаёт, его место не передаётся; забаненный `p6` указывает кошелёк — выплата `SEASON` не создаётся. Автоматических выплат и отметок `PAID` нет — только ручная отметка в Payouts Queue.

## Контур 2 — Frontend / E2E QA (Playwright, пользовательские пути)

Каждый сценарий прогоняется на **mobile** и **desktop**, если не указано иное.

### E2E-01. Новый игрок по трекинг-ссылке на mobile
- [ ] **Шаги:** открыть `/r/:code` на mobile, зарегистрироваться, выбрать турнир, сделать прогноз.
- [ ] **Приёмка:** в `TrackingLink` растут `clicks` и `registrations` с правильным `code`.

### E2E-02. Симуляция: угадал, потом ошибся
- [ ] **Шаги:** симулятором завершить матч раунда 1 с верным для игрока исходом; затем матч раунда 2 с неверным.
- [ ] **Приёмка:** сначала переход в следующий раунд, затем экран выбывания (другой участник в раунде 2 угадывает, иначе по SPEC §9 п.1 оба становятся `WINNER`), лидерборд обновлён.

### E2E-03. Тексты (`en`), пустые и ошибочные состояния, сеть
- [ ] **Шаги:** пройти все экраны игрока и админки; открыть пустые списки; вызвать ошибку API; отключить сеть.
- [ ] **Приёмка:** все тексты из `messages/en.json` (на экране нет сырых ключей next-intl), переключателя языка нет; понятные сообщения об ошибках и пустых состояниях.

### E2E-04. Путь админа: турнир и матчи
- [ ] **Шаги:** админ создаёт турнир и матч, отменяет матч, выставляет результат руками.
- [ ] **Приёмка:** изменения видны игрокам, каждое действие есть в `GET /api/admin/audit` (кто и когда).

### E2E-05. Квалификация
- [ ] **Шаги:** новый игрок делает ровно 1 прогноз; затем ровно 2.
- [ ] **Приёмка:** `qualifiedAt` ставится только на втором прогнозе (второй записи `Prediction`); изменение уже сделанного прогноза не квалифицирует; `qualifiedCount` растёт ровно на 1.

### E2E-06. Сквозной путь трекинг-ссылки
- [ ] **Шаги:** клик по `/r/:code`, повторный клик с того же устройства, регистрация, 2 прогноза.
- [ ] **Приёмка:** `clicks +1`, `registrations +1`, на втором прогнозе `qualifiedAt` и `qualifiedCount +1`; повторный клик с того же устройства не удваивает `clicks`.

### E2E-07. Очередь выплат
- [ ] **Шаги:** через `login-as` за `users.p8` (WINNER в `tFinished`, без кошелька) указать крипто-кошелёк в Profile; админ открывает Payouts Queue и отмечает PAID; пытается отметить повторно.
- [ ] **Приёмка:** появляется запись `PENDING` с верным кошельком, `amount = 50.00`, `USDT` (рядом — выплата `p7` на ту же сумму); после отметки статус `PAID` и `paidAt` видны админу и в Profile игрока; повторная отметка невозможна (409 `ALREADY_PAID`).

### E2E-08. Ручной матч с логотипами в раунде турнира
- [ ] **Шаги:** админ создаёт матч вручную с логотипами и добавляет его в раунд турнира; игрок открывает турнир.
- [ ] **Приёмка:** игрок видит команды с логотипами и может сделать прогноз.

### E2E-09. Пользователи: мультиакк-флаг и бан из админки
- [ ] **Шаги:** после `seed` админ открывает Users: `p3`/`p4` (общий `deviceHash`) и `p5`/`p6` (общий `lastIp`); банит `p3`; через `login-as` за `p3` пытается вступить в `tOpen` и сделать прогноз.
- [ ] **Приёмка:** флаг совпадения виден у `p3`, `p4`, `p5`, `p6` и не виден у `p1`; после бана статус `isBanned` виден в списке; игрок видит понятное сообщение об ошибке (переведённое), прогноз не сохранён.

### E2E-10. Экран турнира и Profile
- [ ] **Шаги:** игрок открывает Tournaments и турнир с идущим раундом; затем Profile / Wallet и меняет `displayName`; затем Leaderboard турнира.
- [ ] **Приёмка:** видно «сколько ещё в игре» (`aliveCount`), текущий раунд и таймер до `lockAt`; в Profile — email (если есть), `displayName`, код трекинг-ссылки, статус участия, кошелёк, статус выплаты (сумма и `USDT`); новое имя видно в лидерборде, email других игроков нигде не виден.

### E2E-12. Таймер до `lockAt` по времени симулятора (GGG-30)
- [ ] **Шаги:** после `seed` (`Clock` = `2027-03-10T12:00:00Z`, реальное время — другое) `login-as` `p1`, открыть турнир `tRunning` (текущий раунд `tRunR2`, `lockAt = now+2h`) и список Tournaments; затем `POST /api/staging/simulator/clock` `{ "shiftSeconds": 5400 }`, перезагрузить страницу; затем `{ "shiftSeconds": 1801 }`, перезагрузить. Mobile и desktop.
- [ ] **Приёмка:** первый раз таймер (`role=timer`) показывает ~`2:00:00` (допуск ±1 мин) и уменьшается раз в секунду; после первого сдвига — ~`0:30:00`; после второго — состояние «приём закрыт», форма прогноза недоступна. Таймер не зависит от часов браузера: при `page.clock`/смещённом времени браузера значения те же (смещение берётся из `X-Server-Now`, не из `Date`).

### E2E-11. Баскетбол: нет выбора X
- [ ] **Шаги:** игрок вступает в `tOpenBasket` и открывает прогноз на `basket1`.
- [ ] **Приёмка:** доступны только 1 и 2, кнопки X нет; прогноз сохраняется.

### E2E-13. Match Center: от каталога до раунда (desktop; mobile — просмотр списка и карточки)
- [ ] **Шаги:** после `seed` админ открывает Match Center → Соревнования: видит `Seed Premier`, `Seed Champions Cup`, `Seed Hoops League` и расход квоты; ищет в каталоге `Seed National Cup` → «Отслеживать» → «Синхронизировать сейчас»; переходит в Матчи, фильтрует по соревнованию `Seed Champions Cup` и периоду «Будущие», открывает карточку `fake-ucl-1`; выбирает `fake-ucl-1` и `fake-epl-3` → «Создать раунд» в турнире `tOpen`; через `login-as` игрок `p3` вступает в `tOpen` и открывает турнир.
- [ ] **Приёмка:** соревнование отмечено «Отслеживается», после синка счётчик матчей вырос, время последней синхронизации показано; фильтр показывает только `fake-ucl-1` со стадией «Quarter-finals»; карточка показывает время, статус, источник `API`, раунд/турнир (после создания раунда) и историю; раунд создан с 2 матчами и `lockAt` = самый ранний старт; игрок видит новый раунд с обоими матчами и может сделать прогноз. Все тексты — из `messages/en.json`.

### E2E-14. Очередь «Требует внимания» и массовая отмена
- [ ] **Шаги:** после `seed` админ открывает вкладку «Требует внимания»; видит `pendingYesterday`; выбирает в таблице матчей `pendingToday` и `pendingYesterday` → «Отменить» (массово) и подтверждает; открывает карточку `pendingYesterday`; затем ставит override результата одному матчу из очереди.
- [ ] **Приёмка:** счётчик очереди и причина («результата нет») видны; после массовой отмены показан итог по каждому матчу (успех/ошибка), оба `CANCELLED`, в карточке — запись истории `MATCH_CANCEL` с именем админа; после override матч исчезает из очереди без перезагрузки данных вручную (повторный запрос списка). Ошибка API (например, 409) показывается понятным переведённым текстом.

### E2E-15. Live без перезагрузки (desktop + mobile)
- [ ] **Шаги:** после `seed` `p1` (`login-as`) открывает экран турнира `tRunning`, делает прогноз в `tRunR2`; во второй вкладке админ/QA: `provider/fixtures` + `provider/sync` переводят `r2m1` в `LIVE` `1-0`, затем `clock` на `lockAt − 30s`, затем `+31s`, затем результаты и `settle`. Повторить с отключённым `EventSource` (Playwright: `page.addInitScript` удаляет `window.EventSource`).
- [ ] **Приёмка:** без перезагрузки страницы: счёт `1-0` и статус «LIVE» ≤ 5 с (SSE) / ≤ 20 с (polling), подпись о частоте обновления счёта; таймер идёт по времени симулятора, на 0 форма прогноза сразу недоступна («приём закрыт»); фаза раунда меняется на «Приём закрыт», после расчёта — итог раунда и мои исходы; `aliveCount` обновлён. В режиме polling — те же данные, сообщения об ошибке нет. Все строки — из `messages/en.json`.

### E2E-16. Сетка турнира и пики других
- [ ] **Шаги:** после `seed` гость и `p1` открывают сетку `tRunning` на desktop и mobile (375 px); `p1` смотрит раунд 1 и раунд 2; `clock` за `lockAt` `tRunR2`.
- [ ] **Приёмка:** раунды по порядку с номером, дедлайном, фазой, матчами (команды, логотипы, время, статус, счёт); раунд 1 — «прошли 2 / выбыли 0», мои исходы «угадал»; раунд 2 до `lockAt` — только «сделано N прогнозов», без распределения и списка игроков; после `lockAt` — распределение 1/X/2 и список `publicName` с выборами. Ближайшие матчи — `r2m1`, `r2m2`. Без горизонтального скролла страницы на 375 px (сетка листается внутри блока). Гость видит сетку без «моих» данных. Сетка `tFinished`: нет раунда с «приём открыт» и таймером.

### E2E-17. Перенос, отмена, ничья — понятные причины
- [ ] **Шаги:** через симулятор и админку: `r2m1` перенесён синком на +24 ч (≤ 48 ч, позже `lockAt`); `r2m2` отменён; в отдельном раунде все матчи отменены и приём закрыт; раунд перенесён админом; футбольный матч — ничья; баскетбольный раунд `tBasketR1`.
- [ ] **Приёмка:** для каждого случая — текст из таблицы SPEC §11.3 рядом с матчем/раундом: «перенесён с X на Y, по-прежнему учитывается»; «отменён, не учитывается»; «раунд на паузе — никто не выбывает»; «новый дедлайн, прогнозы сохранены»; «ничья: прошли только выбравшие X»; в баскетболе X не предлагается; для `MISSED` — «прогноз не сделан — выбывание».

### E2E-18. Мастер турнира на одном экране (desktop)
- [ ] **Шаги:** админ: «Новый турнир» → имя → параметры (`FOOTBALL`, `prizePool = 0`, даты) → выбирает 2 матча из списка Match Center в мастере → «Создать раунд» → ещё раунд → удаляет его (подтверждение) → правит `lockAt` на время позже старта матча (ошибка) → исправляет → «Проверка» → «Опубликовать» (подтверждение); отдельно — уходит со страницы после шага «Параметры» и открывает мастер снова.
- [ ] **Приёмка:** все шаги на одной странице без перехода в другие разделы; черновик сохранён на сервере, повторное открытие продолжает с первого незавершённого шага; в списке матчей только будущие свободные не отменённые матчи нужного спорта; ошибка `LOCK_AFTER_KICKOFF` показана переведённым текстом у поля `lockAt`, введённые данные не потеряны; проверка показывает блокеры (публикация недоступна) и предупреждение «призовой пул 0»; диалоги удаления и публикации описывают последствия (SPEC §11.4 п.6), кнопка названа действием; после публикации турнир `OPEN` и виден игроку.

### E2E-19. Прогресс раундов и расчёт в админке
- [ ] **Шаги:** после `seed` админ открывает прогресс `tRunning`; во второй вкладке симулятор: `clock` `+2h1m` + тик, `+4h` (просрочка результата), результаты, `settle`; затем «Завершить вручную» для турнира с `ALIVE ≥ 2` и без открытых раундов (подтверждение вводом названия); прогресс `tFinished`.
- [ ] **Приёмка:** по каждому раунду — фаза, счётчики (в игре / сделали прогноз / без прогноза / прошли / выбыли / бан), матчи с live-статусом и счётом, обновляются без перезагрузки; блокеры с подсказкой и кнопкой действия (Resync/override ведут в карточку матча Match Center); `NO_OPEN_ROUNDS` и кнопка «Завершить» доступна только при `canFinish`; диалог завершения требует ввести название; итог `tFinished` — победители, приз на победителя, выплаты `PENDING`, победитель без кошелька помечен; кнопок выплаты на экране нет (только ссылка на Payouts Queue).

### E2E-20. Сезон и очки игрока (mobile + desktop)
- [ ] **Шаги:** после `seed` через `login-as` за `p1` открыть экран Season и Profile; переключить сезон на `2027-02`; выполнить BE-55 и обновить Profile; гость открывает Season.
- [ ] **Приёмка:** Season `2027-03`: 4 строки, места 1–4, призовые места помечены, моя строка (`SeedAlpha`, 3-е) выделена; `2027-02` — история (3 строки, сезон завершён). Profile: баланс, очки и место в сезоне, история начислений с турниром и раундом; после BE-55 — новые записи без перезагрузки страницы не обязательны, после перезагрузки — видны. Гость видит лидерборд без «моего места». Все тексты — ключи `en.json`, нет горизонтального скролла на mobile.

### E2E-21. Админ: журнал очков и ручная корректировка (desktop)
- [ ] **Шаги:** Users → `p1` → вкладка очков; «Скорректировать»: `+15`, причина; повторный клик «Сохранить» (двойной клик); попытка `-1000`.
- [ ] **Приёмка:** журнал с фильтром по сезону/причине; после корректировки — баланс 25, одна новая запись с причиной и админом, двойной клик не дал двух записей; `-1000` — понятный текст `POINTS_BALANCE_NEGATIVE` у поля, форма не сброшена; запись видна в журнале аудита. Стиль «Command Deck».

### E2E-22. Админ: кластеры и удержание выплаты (desktop)
- [ ] **Шаги:** каждый игрок — в **отдельном** browser context (иначе общий `localStorage` даёт общий `x-device-id` и лишние кластеры). Выполнить шаг (а) BE-62 через Profile `p8`; админ открывает Antifraud, затем Payouts Queue с фильтром «на удержании»; пытается отметить PAID; снимает удержание с причиной (диалог подтверждения); отмечает PAID.
- [ ] **Приёмка:** Antifraud показывает кластер `{p7, p8}` (общий кошелёк) и кластеры seed; у выплаты `p8` — флаг и причина удержания, кнопка PAID недоступна (или даёт текст `PAYOUT_ON_HOLD`); после снятия — видно, кто и когда снял, PAID проходит. Ни одного автоматического бана.

### E2E-23. Админ: итоги сезона (desktop)
- [ ] **Шаги:** Seasons → `2027-03` (кнопка «Подвести итоги» недоступна: сезон идёт) → `2027-02` → «Подвести итоги» (диалог с призами и предупреждением о кластерах) → подтвердить → перейти в Payouts Queue.
- [ ] **Приёмка:** после подтверждения сезон `FINALIZED`, призы и статусы выплат видны; в Payouts Queue — выплата `SEASON` `p5` на удержании; повторно подвести итоги нельзя (кнопки нет / текст `SEASON_ALREADY_FINALIZED`).

## Дополнительные проверки ревью (Guardrails)
- [ ] Нет покупок очков, жизней или иной платной логики для игрока.
- [ ] Нет переводов в БД, сырого JSON-конфига без Zod, экономики Point Flows. Актив выплаты (`USDT`) — в типизированном конфиге `packages/shared`, не в БД.
- [ ] Логика выбывания, победителя, пересчёта, бана и суммы выплаты (пропуск, ничья, отменённый матч, 1–5 матчей, `A = 0/1/≥2`, тайбрейк кандидатов, «воскрешение», floor и фиксация `prizePerWinner`, перенос провайдером ≤ 48 ч) покрыта unit-тестами Vitest — обязательное условие вместо ревью человеком (SPEC §7 п.7).
- [ ] Симулятор недоступен в production (404) — см. BE-19.
- [ ] Каждый мутирующий `/api/admin/*` пишет `AdminAuditLog` в той же транзакции (исключение — только `POST /api/admin/uploads/logo`, см. контракт §6).
- [ ] fake-`SportsProvider` и симулятор не регистрируются вне `APP_ENV=staging|preview`.
- [ ] `isBanned` и `role` проверяются по БД, а не из сессии.
- [ ] Match Center (GGG-117): сезон — только атрибут (`Competition.currentSeason`, `Match.season`), нет сезонных рейтингов/очков/наград; бюджет квоты и набор соревнований по умолчанию — типизированный конфиг/константы `packages/shared`, не БД и не JSON; все запросы к провайдеру проходят через счётчик квоты; новые Zod-схемы и типы — только в `packages/shared`.
- [ ] Публичные данные главной (GGG-148, GGG-162, §4.1): эндпоинты `/api/public/*` (включая `tournaments/running`) не требуют сессии и не отдают PII / `User.id` / служебные поля провайдера; турниры `DRAFT` не видны; время — `Clock`; кеш — только серверный (`Cache-Control: no-store`), TTL — константы `PUBLIC_CACHE_TTL_SECONDS` в `packages/shared`; ответы валидируются схемами `packages/shared/src/schemas/public.ts`.
- [ ] Каждая мутация Match Center пишет `AdminAuditLog` (исключения — `COMPETITION_SYNC` отдельной транзакцией и по записи на матч в `bulk`, контракт §6 «Аудит»); синк и импорт не пишут админ-журнал, а пишут `MatchSyncLog`.
- [ ] Phase 2 (GGG-165, SPEC §12): журнал `PointLedgerEntry` только дополняется (нет `update`/`delete` вне `seed`); начисления — в транзакции события, сверкой слотов (`planLedgerDeltas`), повтор ничего не добавляет; правила начисления, призы сезона и пороги антифрода — типизированный конфиг `packages/shared` + Zod, **не БД и не JSON в админке**; очки нельзя купить, продать, обменять на деньги или вывести; нет рейка, уровней, магазина, сбросов баланса; нет автоматических выплат USDT и автоматических банов; отметка `PAID` выплаты на удержании невозможна; IP / устройство / кошелёк не попадают в публичные ответы и в `meta` аудита; время — только `Clock`.
- [ ] Секретов в репо нет.

## Формат баг-репорта
Задача в Paperclip со статусом `bug-found` и ссылкой на PR:
1. Заголовок
2. Шаги воспроизведения
3. Ожидание и факт
4. Скриншот или трейс Playwright
5. Лог сервера
6. Ссылка на preview и коммит

QA не чинит баги сам. После 3-го цикла фикса по задаче — `needs-human`.
