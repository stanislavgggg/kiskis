# Админка: мастер турнира и прогресс раундов (GGG-166 → GGG-99, SPEC §11.4–11.5)

Стиль — «Command Deck» (`admin.md` v2, `admin-tokens.json`, `.admin-theme`): плотность 14/20, строка 36 px, `AdminStatusPill` (иконка + текст, без пульса), один лайм-CTA на экран, `DetailPanel`/`AlertDialog`/тосты — паттерны `admin.md` §C. **Не Olympiq**: ни крупных цифр, ни `label-data`. Match Center (каталог, карточка матча, override/resync, конструктор раунда) переиспользуется, не переделывается. Desktop-first (≥md), на mobile — рабочий (§5). Данные — `API_CONTRACT.md` §6 «Мастер турнира и прогресс раундов». Админка только отображает: блокеры, готовность, фазы приходят с сервера.

## 1. Мастер турнира `/admin/tournaments/new` и `/admin/tournaments/[id]/setup` (DRAFT)
Один экран — четыре секции-шага подряд (без перехода в другие разделы); слева липкий **StepRail** (нумерованный список шагов со статусом), справа контент. Черновик сохраняется на сервере сразу (автосейв секции по blur/«Save»); повторное открытие прокручивает к первому незавершённому шагу.
```
┌ sidebar ┬ topbar ──────────────────────────────────────────────────────────────────────┐
│         │ Tournaments › Weekend Football Cup   [Draft]            Saved 14:32 UTC       │
│         ├──────────────┬───────────────────────────────────────────────────────────────┤
│         │ ✓ 1 Draft    │ 1  Draft                                                       │
│         │ ✓ 2 Details  │   Name [ Weekend Football Cup               ]  Slug auto       │
│         │ ● 3 Rounds   │ 2  Details                                                     │
│         │   2 rounds   │   Sport (•Football ○Basketball)  Prize pool [500] USDT         │
│         │ ○ 4 Review   │   Starts [12 Dec 2026 14:00 UTC]   Ends [14 Dec 2026 22:00 UTC]│
│         │              │ 3  Rounds                       (§1.3)                         │
│         │ [Publish] ←  │ 4  Review and publish           (§1.4)                         │
│         │ disabled     │                                                                │
│         └──────────────┴───────────────────────────────────────────────────────────────┘
```
- **StepRail:** пункт = иконка состояния + название + короткая сводка («2 rounds · 7 matches»). Иконки: `check` готов, `circle-dot` (лайм) текущий, `circle` не начат, `alert-triangle` — в шаге есть блокер. Клик — скролл к секции. Номера — обычный текст, не крупные цифры.
- Единственная лайм-кнопка экрана — «Publish» в шаге 4 (и дублирует в StepRail, неактивна при блокерах, `aria-disabled`, причина в тултипе/под кнопкой: «2 problems to fix»). Остальное — secondary.

### 1.1 Шаги 1–2: Draft и Details
- Поля — `Input/Select/RadioGroup` Command Deck (32 px), подписи сверху, ошибки под полем (`aria-describedby`). `prizePool` — число + суффикс `USDT` (фиксированный); `startAt/endAt` — datetime в UTC с подписью «UTC» и дублем в локальном времени админа muted.
- **Смена `sport` у черновика с раундами:** `AlertDialog` «Matches of other sports in the rounds will block publishing. Change sport?» (раунды не удаляются; в шаге 3 такие матчи получают блокер `ROUND_SPORT_MISMATCH`).
- Ошибки валидации/контракта (`VALIDATION_ERROR` и др.) — рядом с полем, данные формы не теряются (SPEC §11.4 п.5). Автосейв упал → строка статуса «Not saved — Retry» (danger, `alert-triangle`), значения остаются.

### 1.2 Состояние «Saved / Saving / Offline»
Строка в шапке экрана: `Saved 14:32 UTC` · `Saving…` · `Not saved` · offline-баннер topbar (общий). Уйти со страницы с несохранённым — `AlertDialog` «Leave without saving?».

### 1.3 Шаг 3: Rounds (матчи из Match Center)
Двухпанельный шаг: слева — **список раундов**, справа — **выбор матчей** (на mobile — вкладки `Rounds | Add matches`).
```
┌ Rounds (2) ────────────────────────────┬ Add matches ───────────────────────────────────┐
│ ▾ Round 1 · lock 12 Dec 14:30  [⋯]     │ Football · free · upcoming · not cancelled      │
│   Arsenal–Chelsea   15:00  Premier L.  │ ⌕ Search   Competition ▾   Date ▾               │
│   Man City–Leeds    17:30  Premier L. ✕│ ☐ 13 Dec 15:00 Liverpool–Spurs  Premier League  │
│   ▫ lock before kick-off ✓             │ ☐ 13 Dec 18:00 Roma–Lazio       Serie A         │
│ ▾ Round 2 · lock 13 Dec 14:30  [⋯]     │ ☑ 13 Dec 20:45 Milan–Inter      Serie A         │
│   Liverpool–Spurs …                    │ 1 selected (max 5)                              │
│ [+ New empty round]                    │ [ Create round ]  [ Add to Round 1 ▾ ]          │
└────────────────────────────────────────┴─────────────────────────────────────────────────┘
```
- **Выбор матчей** — таблица Match Center, уже отфильтрованная (`sport` турнира, свободные, будущие, не отменённые; фильтры-чипы нельзя убрать, но можно сузить). Чекбоксы, max 5 на раунд (счётчик «3 of 5»; шестой — disabled + подсказка). Занятые матчи не показываются (не серые «недоступные»), счётчик «12 free matches».
- **Create round** → открывает существующий конструктор раунда (`admin-match-center.md`) в `DetailPanel`: `lockAt` по умолчанию — старт самого раннего матча, подпись «Picks close at the earliest kick-off.»; **Add to round** — выпадающий список раундов.
- Раунд в списке — раскрываемая секция `GridRow`: `index`, `lockAt` (редактируется по клику, inline-пикер), матчи (✕ убирает матч из раунда), `⋯`-меню: Edit lock time, Reorder is by index (не меняется) — пункт отсутствует, **Delete round**. Удаление — `AlertDialog` (§1.5).
- **Предупреждения по раунду** — inline под раундом, иконка + текст (не только цвет): блокер `x-circle` danger, предупреждение `alert-triangle` warning. Показываются **живьём** из `GET .../readiness` (дебаунс 500 мс после правки) — те же тексты, что на шаге 4, но привязаны к раунду/матчу.
- Состояния: loading — skeleton 8 строк в обоих панелях; empty-раундов — «No rounds yet. Pick 1–5 matches and create the first round.»; empty-матчей — «No free upcoming {sport} matches. Import matches in Match Center.» + ссылка в Matches (открывается в новой вкладке, мастер не теряется); error — `ErrorState` на панель + Retry.

### 1.4 Шаг 4: Review and publish
Список готовности (`readiness`): две группы, сверху блокеры.
```
4  Review and publish
   2 problems must be fixed before publishing.
   ✕ Round 2 · Lock time is in the past                 [Edit lock time]
   ✕ Round 1 · Milan–Inter was cancelled                [Remove from round]
   ⚠ Prize pool is 0                                    [Go to Details]
   ⚠ Picks close in 38 minutes — little time to join
   ──────────────
   [ Publish tournament ]   (disabled, 2 problems)
```
| Код | Блок/предупр. | Текст en (ключ `admin.wizard.check.*`) | Кнопка-действие |
|---|---|---|---|
| `NO_ROUNDS` | блокер | «Add at least one round.» | «Add round» (скролл к шагу 3) |
| `ROUND_NO_MATCHES` | блокер | «Round {n} has no matches.» | «Add matches» |
| `ROUND_LOCK_IN_PAST` | блокер | «Round {n}: the lock time has already passed.» | «Edit lock time» |
| `ROUND_LOCK_AFTER_KICKOFF` | блокер | «Round {n}: picks must close before {match} starts.» | «Edit lock time» |
| `ROUND_MATCH_NOT_PREDICTABLE` | блокер | «Round {n}: {match} is cancelled, live or finished.» | «Remove from round» |
| `ROUND_SPORT_MISMATCH` | блокер | «Round {n}: {match} is not a {sport} match.» | «Remove from round» |
| `ROUND_ON_HOLD` | блокер | «Round {n} is on hold.» | открыть раунд |
| `PRIZE_POOL_ZERO` | предупр. | «Prize pool is 0.» | «Edit prize pool» |
| `END_BEFORE_LAST_MATCH` | предупр. | «The end date is before {match} starts.» | «Edit end date» |
| `ROUND_ORDER` | предупр. | «Round {n} closes no later than round {m}.» | «Edit lock time» |
| `FIRST_LOCK_SOON` | предупр. | «First picks deadline is in {minutes} min — players have little time to join.» | — |
- Кнопка действия переводит в нужную секцию/панель и подсвечивает затронутую строку на 2 с рамкой лайм (плоская, без анимации контура).
- Публикация возможна и с предупреждениями (они остаются видимыми); с блокерами — кнопка disabled, **не скрыта**, причина текстом рядом (`aria-describedby`).
- Если `readiness` упал — «Can’t check readiness. Retry.» и Publish disabled.
- Гонка: `POST .../publish` вернул `TOURNAMENT_NOT_READY` → список обновляется по `details.blockers`, toast danger «The tournament changed and is no longer ready.», форма не теряется.
- После успеха: toast «Tournament published», редирект на экран прогресса (§2); статус Draft → Open.

### 1.5 Подтверждения опасных действий (`AlertDialog`, SPEC §11.4 п.6)
Кнопка подтверждения названа действием; destructive — danger-стиль; необратимые — ввод названия турнира.
| Действие | Заголовок / текст (ключ `admin.confirm.*`) | Кнопка |
|---|---|---|
| Публикация | «Publish tournament?» «Players will see it. The sport can’t be changed afterwards.» | Publish |
| Удалить раунд (DRAFT) | «Delete round {n}?» «Its matches become free again. Later rounds shift up by one. This can’t be undone.» | Delete round |
| Удалить турнир (DRAFT) | «Delete tournament?» «Matches become free again. This can’t be undone.» | Delete tournament |
| `OPEN → RUNNING` вручную | «Close joining?» «Players will no longer be able to join.» | Close joining |
| `RUNNING → FINISHED` вручную | «Finish tournament?» «All players still alive win (with tie-break) and the prize is fixed. This can’t be undone.» + поле «Type the tournament name» | Finish tournament |
| Отмена матча (в т.ч. массовая) | «Cancel {n} matches?» «They no longer count. If all matches in a round are cancelled, the round goes on hold. In a settled round, the round is recalculated.» | Cancel matches |
| Override в SETTLED | «Change the result?» «The round will be recalculated. Players may return to the game or be eliminated, and the winner may change.» | Change result |
| Перенос раунда | «Move the deadline?» «Picks reopen until the new deadline. Existing picks are kept.» | Move deadline |
| Resync со снятием override | «Hand back to provider?» «The match will follow the provider’s data again.» | Resync |

## 2. Прогресс раундов и settlement `/admin/tournaments/[id]` (OPEN / RUNNING / FINISHED)
Экран **только чтение** (изменения — существующими действиями с аудитом). Для DRAFT вместо него открывается мастер (§1); ссылка «Setup» остаётся.
```
┌ topbar ───────────────────────────────────────────────────────────────────────────────────┐
│ Tournaments › Weekend Football Cup  [Running]   ● synced 14:32 UTC (4s ago)   [Export] ⋯   │
├───────────────────────────────────────────────────────────────────────────────────────────┤
│ KPI-строка (одна, на линиях): In play 128/512 │ Prize 500 USDT │ Current round 3 │ Can finish: no │
├ Tournament blockers (если есть) ──────────────────────────────────────────────────────────┤
│ ⚠ No open rounds — 2+ players alive, no round waiting. [Add round] [Finish manually]       │
├ Round list (accordion, по index) ─────────────────────────────────────────────────────────┤
│ ▸ Round 1  ✓ Settled   lock 12 Dec 14:30   in play 512 → through 310 · out 202 · removed 0 │
│ ▸ Round 2  ✓ Settled   …                                                                   │
│ ▾ Round 3  ◔ Closed    lock 13 Dec 14:30   in play 128   picks 120 complete / 8 missing    │
│   Blockers (2)  ⚠ Match in progress — Milan–Inter [Open match]   ⚠ Result overdue — … [Resync] [Override]
│   ┌ Match table (36 px rows) ────────────────────────────────────────────────────────────┐ │
│   │ Kick-off │ Match           │ Status      │ Score │ Source │ Picks 1 / X / 2   │ Flags │ │
│   │ 13 Dec 15:00│ Liverpool–Spurs│ ● Live 67′ │ 2–1   │ API    │ 62 / 18 / 20 %     │       │ │
│   │ 13 Dec 18:00│ Roma–Lazio     │ ◷ Awaiting │ —     │ API    │ 40 / 30 / 30 %     │ ⚠ Result overdue │
│   └───────────────────────────────────────────────────────────────────────────────────────┘ │
│ ▸ Round 4  ○ Open   lock 14 Dec 14:30   picks 21 complete / 107 missing — will be out if missing at lock │
└───────────────────────────────────────────────────────────────────────────────────────────┘
```
### 2.1 Элементы
- **KPI-строка** (одна, 4 ячейки, не карточки): in play `aliveCount/totalCount`, prize pool, current round, «Can finish manually: yes/no» (`canFinish`; «no» → подсказка «A round is closed and waiting for results»). Цифры 20/600 tabular-nums.
- **Строка раунда (свёрнутая):** `phase`-пилюля (`AdminStatusPill`: `OPEN` → neutral `circle`; `ON_HOLD` → attention `pause-circle`; `CLOSED` → awaiting `clock`; `SETTLED` → done `check`), `lockAt` (UTC + локальное), итоги: для SETTLED — «through N · out M · removed K»; иначе — «picks complete N / missing M». Бейдж `Blockers · N` (attention) у раундов с блокерами; в свёрнутом виде у текущего раунда раскрытие по умолчанию.
- **Заголовок раскрытого раунда:** причина паузы (`holdReason`) — текст, не код: ALL_CANCELLED «All matches are cancelled — players aren’t eliminated», MATCH_MOVED «A match starts before the lock time».
- **Блокеры раунда** (`rounds[].blockers`) — список в порядке контракта; каждая строка: иконка (`clock` ждать / `alert-triangle` нужно действие), текст, ссылка на матч, **кнопка действия**:
  | Блокер | Тип | Текст en (`admin.progress.blocker.*`) | Действие |
  |---|---|---|---|
  | `ON_HOLD_ALL_CANCELLED` | action | «All matches are cancelled. Move the round and change its matches.» | Move round |
  | `ON_HOLD_MATCH_MOVED` | action | «A match starts before the lock time. Move the round.» | Move round |
  | `LOCK_PENDING` | wait | «Waiting for the worker to close picks.» · >5 мин: «Taking longer than 5 minutes — check the worker.» | (нет) / Open Audit log |
  | `MATCH_NOT_STARTED` | wait | «{match} hasn’t started yet.» | Open match |
  | `MATCH_IN_PROGRESS` | wait | «{match} is in progress. Waiting for the next sync.» | Open match |
  | `MATCH_RESULT_OVERDUE` | action | «No result for {match} after the expected time.» | Resync · Override result |
  | `MATCH_PROVIDER_POSTPONED` | action | «Provider says {match} is postponed.» | Move match time · Cancel match |
  | `SETTLE_PENDING` | wait | «All results are in. Waiting for the worker to settle the round.» | (нет) |
  Различие wait/action: wait — warning-цвет + `clock`, action — attention + `alert-triangle`; текст отличает всегда. Нет блокеров у `OPEN` раунда до `lockAt` — строка «Nothing blocks this round.» (muted, `check`) только у текущего раунда; у остальных блок не рисуется.
- **Блокеры турнира** (над списком раундов): `NO_ROUNDS` «This tournament has no rounds. Add a round.» [Add round]; `NO_OPEN_ROUNDS` «{n} players are alive but no round is waiting. Add a round or finish the tournament.» [Add round] [Finish manually] (Finish — только при `canFinish`).
- **Таблица матчей раунда** — компактная `DataTable` Command Deck (те же колонки/статусы, что Match Center): время, команды, **статус** (`StatusPill`: Live — success `radio`, Awaiting — warning `clock`, Needs attention — attention, Cancelled — muted `ban`, Done — `check`), **счёт** (у LIVE — «2–1» + «67′ если есть», подпись «as of last sync 14:30»), источник (API / Manual + `overriddenAt` иконкой `pencil` с тултипом), распределение 1/X/2 (числа + процент, видно всегда — админ), причины «Требует внимания» (`attentionReasons`, чипы). Строка → `DetailPanel` = существующая карточка матча (Override / Resync / Cancel / Move). Раундовые действия (Move round, Add matches) — меню `⋯` раунда.
- **Переход к override/resync:** из блокера — кнопка открывает `DetailPanel` матча с раскрытой секцией действия (override/resync); хэш-URL `?match=…&action=override`.

### 2.2 Итог турнира (FINISHED) — `Settlement`
Заменяет блокеры. Ячейка «Settlement»: `prizePerWinner` + USDT, победителей N; таблица победителей: `publicName`, кошелёк (✓ set / ✕ missing), статус выплаты (`Pending` warning `clock` / `Paid` success `check` / «—»), строка итогов «{payoutsPending} pending · {payoutsPaid} paid · {winnersWithoutWallet} without a wallet». Предупреждение, если есть победители без кошелька: «{n} winners have no wallet yet. They can add it in their profile.» (`info`). Кнопка **«Open Payouts Queue»** — ссылка, не действие; текст-пояснение «Payouts are marked manually in Payouts Queue.» (`admin.progress.manualPayouts`). Экран ничего не выплачивает.

### 2.3 Live без перезагрузки
- Поток тот же SSE (`/live`) как сигнал; на каждое событие кроме `ping` — перечитывание `progress` не чаще 1/с; без SSE — каждые 15 с. Для DRAFT live нет.
- Topbar-индикатор «synced HH:MM UTC (N s ago)» — общий для админки, к нему добавляется состояние «Reconnecting…»; потеря связи — sticky-баннер admin («Connection lost. Showing data from 14:32.»), действия не блокируются, но мутации при offline disabled.
- Изменившаяся строка/ячейка — плоская подсветка `raised`-цветом на 1.5 с; фокус и раскрытые секции при обновлении **сохраняются** (никакого перерисовывания списка, смещающего строки под курсором: при обновлении порядок строк стабилен — `index`/`startsAt`). `aria-live=polite` для счётчиков (in play, blockers).
- Подпись у живого счёта: «Score as of last provider sync» (`admin.progress.scoreNote`), без «real time».

## 3. Состояния
| Экран | Loading | Empty | Error |
|---|---|---|---|
| Мастер, шаги 1–2 | skeleton формы | — (поля пустые) | ошибка поля inline; «Not saved — Retry» |
| Мастер, шаг 3 | skeleton 8 строк в обеих панелях | см. §1.3 | `ErrorState` на панель + Retry |
| Мастер, шаг 4 | skeleton 4 строк | «All checks passed.» (`check`, success) — только текст, без плашки «Ready!» | «Can’t check readiness. Retry.» |
| Прогресс | skeleton KPI + 4 строки раундов | «No rounds yet.» + [Add round] (у OPEN/RUNNING — это блокер `NO_ROUNDS`) | `ErrorState` на экран + Retry; при ошибке перечитывания — старые данные остаются, в topbar «Update failed — Retry» (warning) |
| Settlement | skeleton таблицы | «No winners.» (если нет, редкий случай) | блок Retry |
Мутации (publish, delete, move) — кнопка в состоянии `Saving…`, повторный клик заблокирован; успех — toast с Undo только где откат возможен (перенос раунда — нет; публикация — нет).

## 4. Компоненты и ключи
Новые: `TournamentWizard`, `StepRail`, `WizardStepSection`, `MatchPickerTable` (на базе Match Center `DataTable`), `RoundDraftList`, `ReadinessList`, `ReadinessItem` (иконка + текст + действие), `TournamentProgress`, `ProgressKpiRow`, `RoundProgressRow`, `RoundBlockerList`, `RoundMatchTable`, `SettlementTable`, `ConfirmDialog` (обёртка `AlertDialog` с типом-подтверждением по имени). Статусы — только `AdminStatusPill`.
Ключи: `admin.wizard.*` (`title`, `steps.*`, `saved|saving|notSaved`, `check.*` из §1.4, `publish`, `blockersCount` ICU plural), `admin.confirm.*` (§1.5), `admin.progress.*` (`kpi.*`, `phase.*`, `hold.*`, `blocker.*`, `tournamentBlocker.*`, `counts.*`, `settlement.*`, `scoreNote`, `synced`, `reconnecting`, `connectionLost`, `manualPayouts`, `empty*`, `error*`). Коды ошибок контракта — через `errors.*` (`TOURNAMENT_NOT_READY` → `admin.wizard.errors.notReady`, `ROUND_NOT_EDITABLE` → `…roundNotEditable`, `INVALID_STATUS_TRANSITION` → `errors.invalidTransition`).

## 5. Mobile (<md)
- StepRail → горизонтальная sticky-полоса шагов (иконки + «2/4»); секции идут столбцом.
- Шаг 3: вкладки `Rounds | Add matches`, нижняя sticky-панель «N selected · Create round». Строки матчей — карточки-строки ≥56 px.
- Шаг 4: действия-кнопки в строках переносятся под текст.
- Прогресс: KPI 2×2 (ячейки на линиях), раунды — аккордеон, таблица матчей → строки-карточки (3 поля: матч, статус+счёт, блокер), `DetailPanel` — полноэкранный Sheet, подтверждения — диалог на всю ширину.
- Touch-цели ≥40 px, горячие клавиши не требуются.

## 6. Доступность
Статус = иконка + текст; `StepRail` — `nav` + `aria-current="step"`; блокеры — `role=list`, итоговое число в `aria-live=polite`; диалоги — focus trap, фокус на безопасную кнопку (Cancel); disabled Publish с `aria-describedby` причиной; контраст — по `admin-tokens.json` (≥7:1 текст, ≥3:1 границы полей).
