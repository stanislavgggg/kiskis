# Админка «Command Deck» v2 (GGG-157) — роль ADMIN

Решение Owner (12.12.2026): админке не нужен шрифт и оформление игрока; главное — удобство «командного пункта». **Структура экранов не меняется** (6 разделов + Audit, Match Center из `admin-match-center.md`); меняются визуал, плотность и паттерны работы с данными. Токены — `docs/design/admin-tokens.json`; значения в `globals.css` (`.admin-theme`) и пресетах Tailwind.

## A. Дизайн-система админки (отличия от игрока)
| | Игрок (`tokens.json`) | Админка (`admin-tokens.json`) |
|---|---|---|
| Назначение | вовлечение, крупные числа | скорость, плотность, сканирование |
| Шрифт | Inter Display, h1 до 90 px, body 20 | Inter, **база 14/20**, таблицы 14, подписи 12, h1 20, KPI 28; `tabular-nums` везде; mono — ID/IP/кошельки/UTC-дифф |
| Заголовок колонки | `label-data` uppercase, трекинг 2.8 px | **12/600, без uppercase** (`.th-admin`) |
| Тема | графит #0E0E0E + линии 1 px | одна тема: холодный тёмный нейтраль (bg #0F1216, surface #161A20, raised #1D222A, line #2A313B), текст #E8EBF0, muted #9BA5B3 — контраст ≥7:1; поля ≥3:1 (#6B7684) |
| Акцент | лайм везде | лайм **только**: основная кнопка (1 на экран), активный пункт навигации, фокус-кольцо, выбранная строка (заливка #1F2A14) |
| Радиус / тени | 0 / нет | 3–6 px; тень только у popover/menu/toast |
| Плотность | кнопка 46 px, touch 44 | строка таблицы **36 px** (compact 32 — переключатель в тулбаре, хранится в localStorage), контролы 32 px (mobile 40 px), padding ячейки 12 px |
| Иконки | Lucide 16–20 | Lucide 14–16, обязательны рядом со статусом |

**Статусы** (цвет — вторичный носитель; всегда иконка + текст; `StatusPill` 20 px, радиус 3 px, без заливки, рамка line + цветной текст/иконка):
| Статус | Цвет | Иконка | Метка |
|---|---|---|---|
| Live | success #5BD08A | `radio` (статичная, без пульса) | Live |
| Awaiting result | warning #E8B04B | `clock` | Awaiting result |
| Needs attention | attention #FF9F5A | `alert-triangle` | Needs attention |
| Cancelled | muted #9BA5B3 | `ban` | Cancelled |
| Failed / error | destructive #FF6B66 | `x-circle` | Failed |
| OK / Paid / Done | success | `check` | Paid / Done |
Статусы доменных моделей (Tournament/Round/Match/Payout) мапятся на эти шесть в одном месте (`AdminStatusPill`), чтобы цвета не расходились между разделами. Warning (ждёт, срок) и attention (нужно действие человека) — разные: «Pending Results» = awaiting, «Overdue / Postponed / Differs from provider» = attention.

**Изоляция стилей.** Тема включается классом `.admin-theme` на корне `AdminShell` и дублируется на `<body>` на время жизни админки (иначе Radix-порталы Dialog/Sheet/Popover/Toast остались бы в стиле игрока). Класс переопределяет те же shadcn-переменные (`--background … --line`, `--radius-sm/md/lg`), поэтому `components/ui/*` работают без форков; нового кода «если админка» в примитивах нет. Скругления примитивов читаются из `--radius-*` (`rounded-md`): у игрока 0 (значения в `:root`), в админке 3/4/6 px. Правила: стили админки не импортируются в экраны игрока и наоборот; игровые компоненты (`LineGrid`, `label-data`, `num-display`, `PickToggle`) в админке не используются; админские (`DataTable`, `StatusPill`, `DetailPanel`, `BulkBar`) не используются в игроке.

## B. Каркас «командного пункта» (≥md)
```
┌ sidebar 232 ┬ topbar 48: [⌕ Search ⌘K]            ● synced 14:32 UTC (2m ago)  UTC 14:34:07  [?]  (A) ┐
│ ▣ LastPick  ├──────────────────────────────────────────────────────────────────────────────────────────┤
│ Dashboard   │ Page title · counts                                       [ Export ] [ + New … ]  ← 1 primary │
│ Tournaments │ Filter chips: ×Live ×Football  + Add filter ▾   Saved views ▾            Clear · Density ▾    │
│ Matches  3! │┌ table (sticky head, 36 px rows) ───────────────────────────────┬ detail panel 480 ───────┐│
│ Users    2! ││ ☐ Kick-off ↑  Match            Status        Score    …        │ Arsenal vs Chelsea  ✕   ││
│ Payouts  5! ││ ☑ 12 Dec 15:00 Arsenal–Chelsea ◷ Awaiting    —                 │ Status · Score · Source  ││
│ Tracking    ││ ☐ …                                                            │ History · Used in rounds ││
│ ───────     ││                                                                │ [Override] [Cancel] ⌫    ││
│ Audit log   │└ 3 selected  [Round builder] [Move time] [Cancel]  Clear  ──────┴─────────────────────────┘│
│ (A) Sign out│ 1–50 of 140                                                           ‹ Prev  Next ›       │
└─────────────┴──────────────────────────────────────────────────────────────────────────────────────────┘
```
- **Боковая навигация** постоянно видна (≥md); сворачивается в иконки 56 px (кнопка `[` ). Пункты: Dashboard, Tournaments, Matches, Users, Payouts, Tracking links; Audit log — вторичным пунктом под разделителем. <md — drawer + нижняя sticky-строка «Search · Filters».
- **Счётчики «требует внимания»** в навигации: бейдж с числом (attention-цвет + иконка `alert-triangle`, `aria-label="3 need attention"`); 0 — бейджа нет. Источники — существующие агрегаты: Matches = `attention/summary` (Match Center, SPEC §10 п.6), Payouts = число PENDING, Users = число с Flag. Обновление по polling 60 c + при фокусе окна; ошибка счётчика — тихо скрыть бейдж, не ломая навигацию. Новых эндпоинтов не вводим: если агрегата нет, бейдж не показывается (Frontend → задача Architect).
- **Topbar 48 px:** глобальный поиск, индикатор синка, серверное время, помощь по хоткеям, меню админа (Sign out).
- **Серверное время и синк.** Всегда видны: `UTC 14:34:07` (часы тикают от серверного времени, полученного при загрузке, + дрейф; в staging/preview — время `Clock`-симулятора, подпись «simulated») и «Synced 14:32 UTC · 2m ago» (последний успешный синк матчей: `max(lastSyncedAt)`; >30 мин — attention-цвет + иконка + «Sync stale»; `lastSyncError` — danger + «Sync failed»). Клик → Match Center / Competitions. Все времена админки — UTC, подпись «UTC» у каждого поля времени.
- Контент на всю ширину (без `max-w-[1200px]`), padding 20 px; формы — ≤640 px.

## C. Паттерны
1. **Глобальный поиск (`⌘K` / `Ctrl+K`, `/`).** Command-palette (`Dialog` + список): секции «Go to» (разделы), «Matches / Tournaments / Users» (поиск по существующим list-эндпоинтам с параметром `q`, дебаунс 250 мс, ≤5 результатов в секции), «Actions» (New tournament, New match, Import). Enter — переход, `↑↓` — выбор. Пусто: «Nothing found for “…”». Ошибка секции — строка с Retry, остальные секции живы.
2. **Фильтры-чипы с сохранением в URL.** Каждый фильтр — чип `Field: value ×`; «+ Add filter» открывает меню полей. Состояние (фильтры, сортировка, поиск, `view=table|days`, `page/cursor`, выбранная запись `id=`) — **query-строка**; ссылка воспроизводима, back/forward работают, дефолты в URL не пишутся. «Clear all». «Saved views» — v2 (в MVP не делаем; не вводить хранилище).
3. **Таблица (`DataTable`).** Липкая шапка (`top: 48px`, z 10), сортировка кликом по заголовку (`aria-sort`, стрелка; поддерживается только то, что есть в контракте — для остального заголовок без стрелки), строка 36 px, hover `accent`, выбранная — `selected` + левая линия лайм 2 px, фокус строки — кольцо; колонка чекбокса 40 px; числа справа, `tabular-nums`; длинный текст — truncate + tooltip; ID/IP/кошелёк — mono + `Copy`. Клавиатура: `j/k` или `↑/↓` — строка, `Space` — выбрать, `Enter` — открыть панель. Пагинация — как в контракте (курсор «Load more» либо страницы), счётчик «1–50 of 140».
4. **Выбор и массовые действия.** `shift+click` — диапазон, `⌘A` — все на странице; **BulkBar** прилипает к низу таблицы (z 30): «3 selected (max 50) · действия · Clear». Лимиты и результат («Done: 2 changed, 1 failed» + Retry failed) — по `admin-match-center.md` §1.5. Bulk только там, где контракт его даёт (Matches); в Users/Payouts выбор без bulk не показываем.
5. **Боковая панель-карточка записи (`DetailPanel`).** Клик/Enter по строке открывает панель справа (480 px, ресайз 400–640) **без ухода со списка**: список остаётся скроллабельным и интерактивным, выбранная строка подсвечена, `↑/↓` в списке переключает запись, `Esc` закрывает. URL получает `?id=…` (deep-link). Шапка панели: название, статус, `Open full page ↗` (для сложных — карточка матча `/admin/matches/[id]`), `✕`. Тело — секции-аккордеоны (Details, History, Used in, Actions). <lg — полноэкранный `Sheet` снизу вверх. Редактирование — в панели; несохранённые изменения → подтверждение при закрытии.
6. **Опасные действия.** Три уровня: (a) обратимые — выполняются сразу, тост с «Undo» (ниже); (b) необратимые с малым ущербом (Cancel match, Unban) — `AlertDialog` с описанием последствий и **именем объекта** в тексте; (c) критичные (Ban, Mark as paid, Override result, массовая отмена >1 записи) — `AlertDialog` с текстовым подтверждением: дополнительный чекбокс «I understand this can’t be undone» либо ввод ключевого слова (число матчей / «PAY»), кнопка destructive disabled до подтверждения. В диалоге всегда «Logged in the audit trail». Focus на «Cancel» по умолчанию; Enter не подтверждает (c).
7. **Тосты с отменой.** Снизу справа, 6 с (hover/focus — пауза), `role="status"`; обратимые мутации (смена статуса шага вперёд недоступна для отката — без Undo; доступны: track/untrack, assign/unassign round, смена фильтров) — кнопка **Undo** выполняет обратное действие тем же API; если откат невозможен контрактом — Undo не показываем (не обещаем). Ошибки — danger-тост 10 с, без автозакрытия при `PROVIDER_*`; многострочные результаты bulk — в Dialog, не в тосте.
8. **Горячие клавиши** (`?` — оверлей справки; отключены в полях ввода и открытых диалогах):
   | Клавиша | Действие |
   |---|---|
   | `⌘K` / `Ctrl+K`, `/` | глобальный поиск |
   | `g` затем `d/t/m/u/p/r/a` | Dashboard / Tournaments / Matches / Users / Payouts / tRacking / Audit |
   | `n` | New (по разделу: tournament / match / tracking link) |
   | `j` `k` / `↑` `↓` | строка вниз/вверх; `Enter` — панель; `Esc` — закрыть |
   | `x` / `Space` | выбрать строку; `⌘A` — все на странице |
   | `f` | фокус на фильтрах («+ Add filter») |
   | `[` | свернуть/развернуть навигацию |
   | `?` | справка по клавишам |
   Деструктивных одиночных хоткеев нет (Ban/Cancel/Mark paid — только через меню → диалог).
9. **Состояния** (обязательны у каждого раздела): loading — skeleton строк 36 px (8 шт.) с задержкой 150 мс; empty — иконка + «что это» + CTA; error — `ErrorState` + Retry **на блок**; offline — sticky-баннер под topbar, мутации disabled; 403 — заглушка; stale — «Synced … ago» attention; «Deadline passed / eliminated» применимо к игроку и в админке показывается как статус записи (Round: Locked/Settled; Match: Live/Finished).
10. **Mobile (<md).** Таблица → карточки-строки (высота ≥56, 3 ключевых поля + статус, меню `…` ≥40 px); панель записи — полноэкранный Sheet; фильтры — Sheet «Filters · N» со sticky-кнопкой «Show N»; bulk — режим «Select»; хоткеи не рассчитываем. Проектируем начиная с 390 px; админка — рабочий инструмент ≥md, на mobile — срочные действия (результаты, Mark paid, Ban).
11. **Доступность.** Контраст текста ≥4.5:1 (muted ≥7:1), границы полей ≥3:1; фокус — кольцо лайм 2 px с offset 2; статус не только цветом; `aria-sort`, `aria-selected`, `aria-live=polite` для счётчиков и тостов; целевые зоны ≥24 px (desktop), ≥40 px (mobile).
12. **i18n.** Все новые строки — ключи next-intl (`admin.shell.*` — навигация/поиск/синк/время; `admin.shortcuts.*`; `admin.bulk.*`; `admin.filters.*`; `admin.status.*`; `admin.undo`), правило `namespace.screen.element`, ICU plural. Никаких строк в БД; язык добавляется JSON-файлом.

## D. Что меняется в существующих разделах (структура и API — прежние)
| Раздел | Было | Станет |
|---|---|---|
| Все | Card + крупная типографика, nav 240 px, touch 44 | `.admin-theme`; sidebar 232 + topbar (поиск, UTC, синк); таблицы 36 px; `DetailPanel`; чипы фильтров в URL; одна primary-кнопка на экран |
| **Dashboard** | 4 `AdminKpiCard` 3xl | KPI 28 px в компактных карточках 72 px; каждая кликабельна в раздел с фильтром; блок «Needs attention» (≤5 строк-ссылок: overdue matches, pending payouts, flagged users) над KPI; индикатор синка; ошибка одной карточки — «—» + retry |
| **Tournaments** | список + Dialog/Sheet формы | таблица 36 px + `DetailPanel` (Details/Rounds в аккордеонах, Add round и Postpone — в панели); смена статуса — «Move to …» с `AlertDialog` уровня (b); чипы фильтров Status/Sport; `Needs decision` — attention-pill |
| **Matches (Match Center)** | таблица + форма | см. раздел E |
| **Users** | таблица + Popover флага | таблица + панель (связанные аккаунты прямо в панели вместо Popover); чипы Flagged/Banned; Ban — уровень (c); wallet/IP/hash — mono + Copy |
| **Payouts** | очередь + диалог | очередь, PENDING сверху с счётчиком в навигации; Mark as paid — уровень (c) (чекбокс подтверждения); `Banned — payout blocked` как attention-pill + disabled; Amount справа tabular |
| **Tracking** | таблица + мини-бар воронки | таблица 36 px; воронка — числа в трёх колонках (clicks → registrations → qualified) + тонкий бар 4 px под ними; `New link` — по `n`; Copy URL в строке |
| **Audit** | read-only таблица | та же `DataTable`, фильтры-чипы Admin/Action/Target в URL, mono для target id, панель с полным описанием записи; без действий |

## E. Применение к Match Center (PR #47, GGG-119; `admin-match-center.md`)
Структура экранов, табы (Matches · Competitions · Needs attention · N), вид Table/Days, карточка матча, Round builder Sheet, bulk-диалоги **остаются как в #47**. Меняется визуал и плотность:
1. Таблица Matches — строки **36 px** вместо двухстрочных: «Was {time}» и «Edited by admin» уходят из второй строки в иконки в ячейке Kick-off (`history` — tooltip «Was 11 Dec 20:00 UTC»; `pencil` — «Edited by admin») и в `DetailPanel`; ширина колонок: Kick-off 120, Match flex, Competition 140, Status 150, Score 64, Round 80.
2. Клик по строке открывает `DetailPanel` (карточка матча в сжатом виде: время/исходное, статус, счёт, исход 1/X/2, источник, где используется, распределение прогнозов, история) + «Open full page ↗» на `/admin/matches/[id]`. Полная страница сохраняется (deep-link, длинные таблицы истории).
3. Фильтры: панель из чипов (§C.2) вместо ряда Select’ов; «More filters» (Stage, Team, Assignment, Source) = пункты меню «+ Add filter». Period ToggleGroup — сегмент 32 px. Состояние в URL (в #47 уже требуется) — единый механизм.
4. Квота `QuotaMeter` — компактно в topbar-зоне раздела (строка 28 px под табами; тонкий бар 4 px + «38/100 · 62 left»); ≥80% — warning, исчерпано — attention-pill «Quota used up». Подпись «Times are UTC.» заменяется постоянным `UTC hh:mm:ss` в topbar.
5. Бейдж «Needs attention · N» на табе и в боковой навигации (Matches) — один и тот же источник (`attention/summary`), одно число.
6. Статусы Match → пилюли из §A: Scheduled — нейтральная (muted), Live, Finished (OK-иконка `check`, muted-текст), Cancelled; причины очереди — attention-pill с короткой фразой.
7. Вид Days: `GridCell` игрока заменить на ячейку 7-колонной сетки с линиями line 1 px, радиус 4 px, «Today» — лайм-рамка 1 px + подпись; числа 20 px (не `num-md`).
8. Bulk-bar, Round builder, Sheets, Dialog-диалоги — паттерны §C.4/C.6 (Cancel многих — уровень (c)); результат bulk — Dialog как в #47.
9. Competitions: строки 36 px (в Tracked — 44 из-за двух строк названия «Name / Country · Sport» допустимо одной строкой «Premier League · England · Football» с truncate), Switch и «Sync now» компактные 32 px, Sync failed — attention/danger-pill с иконкой.
10. Хоткеи раздела: `n` — New match, `i` — Import, `r` — Round builder (при 1–5 выбранных), `t` — Today.
Ключи `admin.matchCenter.*` из #47 переиспользуются без изменений; новые строки — только в `admin.shell/shortcuts/bulk/filters/status` (§C.12).

## F. Порядок внедрения (для Frontend, GGG-123 стартует после этого PR)
1. (Сделано в PR GGG-157) `.admin-theme`, токены, пресеты, `rounded-md` в примитивах, класс на `AdminShell`.
2. Админские компоненты в `components/admin/`: `AdminStatusPill`, `DataTable` (sticky/sort/select), `FilterChips` (URL-state), `DetailPanel`, `BulkBar`, `CommandPalette`, `ShortcutsProvider`, `ServerClock` + `SyncIndicator`, `ConfirmDialog` (уровни b/c), `UndoToast`.
3. Перевод разделов по §D; Match Center (GGG-123) — сразу на новых компонентах.
Расширение API (агрегаты счётчиков, `q`-поиск, серверное время) — только через Architect; без него бейджи/поиск/часы скрываются, UI не ломается. Серверное время: `Date` заголовок ответа API или существующий `Clock`-эндпоинт (если нет — часы показывают UTC браузера с подписью «local clock»).

---
# Разделы (макеты — без изменений структуры; стиль — §A–E)

## 1. Dashboard `/admin`
```
┌ Total Users ┐ ┌ Active Tourn. ┐
│    1 248    │ │      3        │
└─────────────┘ └───────────────┘
┌ Today's Fixtures ┐ ┌ Pending Results ┐
│       14         │ │  2  (warning)   │  ← клик ведёт в Matches c фильтром
└──────────────────┘ └─────────────────┘
```
4 `AdminKpiCard` (число 3xl mono, подпись muted, иконка). 1 колонка (mobile) → 2×2 (sm) → 4 в ряд (lg). Pending Results > 0 → warning-акцент. Ошибка по одной карточке не ломает остальные (inline «—» + retry). Empty: нули допустимы.

## 2. Tournaments & Rounds `/admin/tournaments`
Список: Name, Sport, Prize pool, Status (StatusBadge), Start/End, действия. Кнопка `New tournament` (primary).
Форма (Sheet на mobile, Dialog на ≥md): Name, Slug (авто, readonly-подсказка), Sport (Select; блокируется после DRAFT), Prize pool, Start/End (datetime), Status — шаги вперёд `DRAFT→OPEN→RUNNING→FINISHED` кнопкой «Move to <next>» (не свободный Select). Удалять — только DRAFT (иначе disabled + tooltip).
Детальная страница: вкладки `Details | Rounds`. Rounds: список слотов `#index · lockAt · status (PENDING/LOCKED/SETTLED) · N matches`; `Add round` (index, lockAt, выбор 1–5 матчей из неназначенных; счётчик «3/5», шестой не даётся); `Postpone` (диалог с новым lockAt; семантика ⏳ §9 п.3); чип `Needs decision` (warning), когда все матчи отменены. Валидация — inline (Zod).
Empty: «No tournaments yet» + CTA. Ошибки: `INVALID_STATUS_TRANSITION` → inline.

## 3. Matches + Manual Form `/admin/matches`
> **Расширено GGG-119:** раздел стал Match Center (соревнования, календарь, карточка матча, очередь «Требует внимания», конструктор раунда) — см. `admin-match-center.md`. Ниже — прежняя форма ручного матча и действия override/cancel, они сохраняются.
Мастер-таблица: Start, League, Home vs Away (с `TeamLogo`), Sport, Source (`API`/`MANUAL` бейдж), Status, Round, Score, действия. Фильтры: дата, sport, league, source, status, «Unassigned». Кнопка `Import from provider` (secondary) и `New match` (primary).
```
Manual match form
 Sport      (• Football  ○ Basketball)
 League     [__________]
 Team 1     [__________]  Logo [ ⬆ Upload ] (preview 40px)
 Team 2     [__________]  Logo [ ⬆ Upload ]
 Start date/time [ 2026-12-12 15:00 ]
 [Cancel]                [ Create match ]
```
Логотипы: PNG/SVG/WebP ≤ 512 KB, квадрат; превью + «Remove»; fallback — инициалы. Действия в строке `…`: Assign to round, `Override result` (Dialog: status, winner 1/X/2 — X disabled для баскетбола с подсказкой `drawUnavailable`, счёт home/away; подпись «Manual result — sync won't overwrite it»), `Cancel match` (AlertDialog: «No one is eliminated because of this match»). У вручную изменённых — метка «Overridden by <admin>, <time>».
Empty: «No matches» + CTA Import/New. Loading/error/offline — общие.

## 4. Users `/admin/users`
Колонки: Email (или «Telegram user»), Wallet (mono, сокращённо + copy), Last IP, Device hash (сокр.), **Flag**, Banned, действия. `FlagChip` «Shared IP/device · 3» (warning, иконка) — по клику Popover со списком связанных аккаунтов (read-only). Кнопка `Ban` (danger outline) / `Unban`; AlertDialog: «Banned players can't submit picks. Saved data is kept. Payouts are blocked.» Фильтры: Flagged only, Banned only; поиск по email. Без Points/Team. Empty: «No users found» (при поиске — `common.noResults`).

## 5. Payouts Queue `/admin/payouts`
Колонки: Email, Crypto wallet (mono + copy), Amount, Status (PENDING/PAID), Paid at, действие `Mark as paid`. Подсказка на странице: «Payouts are sent manually outside LastPick. Mark as paid after sending.» PENDING сверху. AlertDialog подтверждения (необратимо; повтор → `errors.alreadyPaid`). Для забаненного победителя кнопка disabled + «Banned — payout blocked» (`errors.payoutUserBanned`). Amount — как есть из API (⏳ §9 п.2). Empty: «Nothing to pay out yet».

## 6. Tracking Links `/admin/tracking`
Колонки: Campaign, URL `/r/:code` (mono + `Copy`), Unique clicks, Unique registrations, Qualified. Воронка в строке — мини-бар `clicks → registrations → qualified` (3 сегмента lime-оттенков + числа; цвет не единственный носитель — подписи). Подсказка: «Qualified = 2+ picks». `New link` (Dialog: Campaign name → URL генерируется). Empty: «No tracking links yet» + CTA.

## 7. Audit log `/admin/audit` (вторичный пункт)
Read-only таблица: When, Admin, Action, Target. Фильтры по action/админу. Empty/error — общие.
