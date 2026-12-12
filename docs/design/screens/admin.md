# Админка (6 разделов + аудит) — доступ role=ADMIN

Каркас: <md — top bar + drawer (burger), ≥md — боковая панель 240 px (Wordmark, 6 пунктов, затем «Audit log» вторичным пунктом). Контент — Card + `DataTable` (shadcn `table` + сортировка/фильтры/пагинация). На мобиле таблицы → карточки-строки (ключевые 3 поля + «…» меню действий). Любое необратимое действие — `AlertDialog` с повторением смысла («Mark as PAID? This can't be undone.»). После действий — toast; ошибки контракта → `errors.*`. Все мутации пишутся в AdminAuditLog на бэкенде (UI только показывает «Logged»-подсказку в диалогах).

Общие состояния для каждого раздела: **loading** — skeleton таблицы (5 строк); **empty** — EmptyState с CTA создания; **error** — ErrorState + Retry; **offline** — баннер, мутации disabled; **forbidden (403)** — «You don't have access» (страница-заглушка).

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
