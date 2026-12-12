# Match Center `/admin/matches` — макеты админки (GGG-119, эпик GGG-113)

Источники: `SPEC.md` §10, `API_CONTRACT.md` §6 «Match Center» (GGG-117), `DESIGN.md`, `screens/admin.md` §3 (этот документ заменяет и расширяет §3 «Matches + Manual Form»). Дизайн не вводит эндпоинтов и полей: всё, что показано, есть в контракте. Бизнес-логики нет — только структура, состояния и ключи `admin.matchCenter.*` (`apps/web/messages/en.json`). Эмодзи нет, иконки — Lucide. Время в UI — **UTC** (подпись у каждого поля времени и в шапке раздела).

## 0. Каркас раздела
Раздел 3 админки остаётся одним пунктом меню («Matches»; разделов по-прежнему 6). Внутри — `Tabs` (активный — лайм-подчёркивание), каждый таб — своя ссылка:

| Таб | Путь | Что |
|---|---|---|
| Matches | `/admin/matches` | таблица + вид по дням + фильтры + массовые действия |
| Competitions | `/admin/matches/competitions` | отслеживаемые + каталог провайдера + квота |
| Needs attention · **N** | `/admin/matches/attention` | очередь (счётчик из `attention/summary`; N>0 — warning-точка + число, 0 — просто текст) |

Карточка матча — `/admin/matches/[id]` (deep-link из любой строки, из Dashboard «Pending Results» и из очереди). Конструктор раунда — `Sheet` поверх раздела (не отдельная страница), чтобы выбор матчей не терялся.
Над табами — тонкая строка «квота»: `QuotaMeter` (§2.4) в компактном виде + «Times are UTC.». На mobile табы — горизонтальный скролл без переноса, строка квоты уходит под табы.

Общие состояния (как `admin.md`): loading — skeleton по форме; error — `ErrorState` + Retry (на каждый блок отдельно: ошибка квоты не ломает таблицу); offline — баннер, все мутации disabled; 403 — заглушка; **провайдер не зарегистрирован** (404 на каталог/usage) — см. §2.5 (раздел работает для ручных матчей).

## 1. Matches (таблица + календарь)

### 1.1 Desktop (≥lg)
```
┌ Matches  Competitions  Needs attention · 3 ───────── Quota 38/100 ▮▮▮▯▯▯ · Times are UTC ┐
├─────────────────────────────────────────────────────────────────────────────────────────┤
│ [ Table | Days ]   [ Search team, stage, league…  ⌕ ]       [Import] [New match]         │
│ Sport ▾  Competition ▾  Stage ▾  Team ▾  Status ▾  Period: Past|Today|Future  In round ▾  │
│ Active filters: ×Football ×Premier League                                  Clear all     │
├───┬───────────────┬────────────────────────────┬──────────┬────────┬───────┬──────┬────┤
│ ☐ │ KICK-OFF UTC  │ Match                      │ Competit.│ Status │ Score │ Round│  … │
├───┼───────────────┼────────────────────────────┼──────────┼────────┼───────┼──────┼────┤
│ ☐ │ 12 Dec 15:00  │ (●) Arsenal  vs  Chelsea   │ PL       │ ○ Sched│  —    │ —    │ …  │
│ ☐ │ 12 Dec 17:30  │ (●) Roma  vs  Lazio        │ Serie A  │ ● Live │ 1 : 0 │ T1·R3│ …  │
│ ☐ │ 12 Dec 12:00  │ (●) Lakers vs Celtics      │ NBA      │ ! Over.│  —    │ T1·R3│ …  │
│   │ ↳ was 11 Dec 20:00 (moved)  · Edited by admin                                        │
├───┴───────────────┴────────────────────────────┴──────────┴────────┴───────┴──────┴────┤
│ 1–25 of 140                                                          ‹ Prev   Next ›     │
└─────────────────────────────────────────────────────────────────────────────────────────┘
```
Колонки: чекбокс · Kick-off (UTC; `label-data` только заголовок, значение `tabular-nums`) · Match (`TeamLogo` 24 px + названия; у ручных — инициалы) · Competition (логотип 16 px + название, `type` — в tooltip; нет соревнования → «League» строкой `league`, muted) · Status (`StatusBadge`: Scheduled / Live / Finished / Cancelled) · Score (`3 : 1`, mono-вес не нужен, `tabular-nums`; «—» без результата) · Round (`T<tournament>·R<index>` ссылка; «Free» muted) · `…`.
Вторая строка ячейки Match (muted, 14 px), только если применимо: «Was {time}» при `originalStartsAt ≠ startsAt` (`movedFrom`); «Edited by admin» (`overridden`); бейджи `Provider/Manual` — в карточке, не в таблице (экономия ширины). Строка с причинами очереди получает **warning-точку + короткий текст** первой причины в колонке Status («Overdue», «Postponed by provider», «Differs from provider», «Cancelled in active round», «Round needs decision»); цвет не единственный носитель.
Клик по строке — карточка. Сортировка по Kick-off ↑/↓ (единственная, как в контракте). Пагинация курсором: «Load more» (не номера страниц).

### 1.2 Панель фильтров
- Всегда видны: **Search** (`q`), **Sport** (Select), **Competition** (Combobox с логотипами + «No competition»), **Period** (ToggleGroup Past / Today / Future, повторный клик снимает), **Status**.
- Под «More filters» (Popover на desktop, `Sheet` на mobile): **Stage** (Select из значений, доступных в выборке), **Team** (input), **Assignment** (Any / In a round / Free), **Source** (Provider / Manual).
- `date` ставится только из вида «Days» (период при этом disabled с подсказкой «Pick one day or a period, not both»).
- Активные фильтры — чипы с ×, «Clear all». Состояние — в query-строке URL (ссылка воспроизводима).
- Empty по фильтрам: «No matches for these filters» + «Clear filters». Совсем пусто: «No matches yet» + CTA Competitions → «Track a competition» / «New match».

### 1.3 Вид «Days»
```
┌ ‹ 7 Dec – 13 Dec ›   [Today]                                       Sport ▾  Competition ▾ ┐
├────────┬────────┬────────┬────────┬────────┬────────┬────────┤
│ Mon 7  │ Tue 8  │ …      │ Sat 12 │ Sun 13 │        │        │   ← 7 колонок ≥lg, список ≥ до lg
│   9    │   0    │        │  14    │   6    │        │        │   ← total (num-md)
│ ▮▮▮▯   │        │        │ ▮▮▮▮▯  │        │        │        │   ← inRound / total (мини-бар + «5 in rounds»)
│ ! 2    │        │        │ ● 3 live│       │        │        │   ← attention (warning) / live
└────────┴────────┴────────┴────────┴────────┴────────┴────────┘
```
Ячейка дня = `GridCell`: дата, `total`, `byStatus` строкой иконок+чисел (Scheduled/Live/Finished/Cancelled, нули не показываем), `inRound`, `attention`. Сегодня — лаймовая рамка 1 px + подпись «Today». Дни без матчей (их нет в ответе) — приглушённая ячейка «No matches». Клик по ячейке → панель под календарём со списком матчей дня (тот же компонент таблицы, `date=` в запросе) и тем же массовым выбором. Диапазон ≤ 62 дней (навигация «‹ ›» шагом в неделю; выбор «From/To» — `Popover`; сверх лимита — inline «Up to 62 days»). Mobile: календарь — вертикальный список дней (строка: дата · total · attention), тап раскрывает матчи дня.

### 1.4 Mobile (<md): таблица → карточки-строки
```
┌─────────────────────────────────┐
│ ☐  12 Dec · 15:00 UTC        …  │
│    (●) Arsenal  vs  (●) Chelsea │
│    PL · ○ Scheduled · Free      │
│    ! Overdue                    │   ← только при причинах очереди
└─────────────────────────────────┘
```
3 ключевых поля (время, команды, статус+раунд) + меню `…`. Фильтры — кнопка «Filters · 2» открывает `Sheet` (полноэкранный, «Show 140 matches» внизу, sticky). Search — всегда сверху. Режим выбора включается долгим тапом/кнопкой «Select», чекбоксы появляются у карточек.

### 1.5 Массовые действия
При ≥1 выбранной строке — **sticky bulk-bar** внизу области (на mobile — над таб-баром админки), на `surface` с верхней линией:
```
┌ 3 selected (max 50)   [ Round builder ]  [ Move time ]  [ Resync ]  [ Cancel ]     Clear ┐
```
- «Select all on this page»; сверх 50 — чекбоксы disabled + «Up to 50 matches at once» (`BULK_MAX_MATCHES`).
- **Round builder** активен при 1–5 выбранных (иначе disabled + tooltip «Choose 1 to 5 matches»), см. §5. **Override результата** в bulk отсутствует намеренно: подсказка в меню «Set result — one match at a time» (у разных матчей разный исход).
- **Move time** — Dialog: переключатель «Set one time / Shift by» → `datetime` UTC **или** `±` минуты + единицы (минуты/часы/дни, итог в минутах ≠ 0, ≤ 86 400); превью «Arsenal vs Chelsea: 15:00 → 16:30» по первым 3 строкам + «and 2 more». Предупреждение, если среди выбранных матчи провайдера: «Moved provider matches stop updating from the provider until you resync them.»
- **Resync** — Dialog с чекбоксом «Also release my manual edits (the provider's data will overwrite them)» (`releaseOverride`), по умолчанию выкл.
- **Cancel** — `AlertDialog`: «Cancel 3 matches? No one is knocked out because of a cancelled match. If every match in a round is cancelled, the round will need your decision.» + «Logged».
- **Результат bulk** (всегда после выполнения, даже если всё успешно): Dialog «Done: 2 changed, 1 failed» со списком по `matchId` в исходном порядке — `Match · ✓ Changed / – Unchanged / ✕ <понятная ошибка из errors.codes>`; кнопка «Retry failed» оставляет в выборе только упавшие. Статусы resync-исходов: Updated / Unchanged / Kept your edit (`skippedOverridden`) / Locked (`skippedLocked`) / Not found at provider (`missing`). Частичный успех — норма, не ошибка экрана. Квота кончилась посреди resync — оставшиеся помечены «Quota used up».

## 2. Competitions

### 2.1 Отслеживаемые (по умолчанию)
```
┌ Tracked (10)   Catalog                                    Sport ▾  Type ▾  Search…   │
│ ┌ API quota — today (UTC) ───────────────────────────────────────────────────────┐   │
│ │ api-sports:football   38 / 100  ▮▮▮▮▯▯▯▯▯▯  62 left · live-sync reserve 20      │   │
│ │ api-sports:basketball  4 / 100  ▮▯▯▯▯▯▯▯▯▯  96 left                            │   │
│ └────────────────────────────────────────────────────────────────────────────────┘   │
├────┬───────────────────────┬────────┬────────┬───────────┬─────────────────┬────┬────┤
│ ▣  │ Premier League        │League  │2026-27 │ 122 past  │ Synced 12 Dec   │[⏻ ]│ ⟳  │
│    │ England · Football    │        │        │ 38 upcom. │ 06:00 UTC       │    │    │
│ ▣  │ Copa del Rey          │Cup     │2026    │ …         │ ! Sync failed:  │[⏻ ]│ ⟳  │
│    │                       │        │        │           │ provider error  │    │    │
└────┴───────────────────────┴────────┴────────┴───────────┴─────────────────┴────┴────┘
```
Колонки: логотип 32 px (fallback — инициалы) · Name + «Country · Sport» · `type` бейдж League/Cup · Season (`currentSeason`, редактируется по клику-карандашу: Dialog «Season», regex `2026` или `2026-2027`, inline-ошибка формата; «Not set» muted при `null`) · Matches «N past / N upcoming» (кроме отменённых — подсказка в tooltip) · Last sync (`lastSyncedAt` относительное + точное UTC в tooltip; «Never» muted; `lastSyncError` — danger-иконка + «Sync failed: provider error / API quota used up», текст предыдущей успешной даты сохраняется) · **Switch «Tracked»** (вкл/выкл, `track`/`untrack`; выкл — `AlertDialog`: «Stop tracking? Imported matches stay and keep their links. Daily import stops for this competition.») · **Sync now** (`⟳`, кнопка с текстом на desktop, иконка на mobile ≥44 px).
- **Sync now**: состояния `idle → loading (spinner в кнопке, строка disabled) → success toast «Synced: {created} new, {updated} updated, {skippedOverridden} kept as edited, {skippedLocked} locked» (+ ссылка «View matches», ведёт в Matches с фильтром competition) / error`. Ошибки: `COMPETITION_SEASON_UNKNOWN` — «The provider didn't tell us the current season. Set it manually and try again.» + кнопка «Set season»; `PROVIDER_QUOTA_EXHAUSTED` — «API quota used up for today. Try again after 00:00 UTC.»; `PROVIDER_ERROR` — «The sports data provider didn't respond. Try again, or add the match manually.» Квота исчерпана (`exhausted`/`reserveOnly`) — кнопка disabled заранее + tooltip «Quota used up for today (UTC)».
- Набор по умолчанию (10 лиг) помечается в строке меткой «Default» (muted, tooltip «Added automatically. Turning it off is remembered.»); у них то же управление.
- Empty: «No tracked competitions» + CTA «Search catalog». Mobile: строка → карточка (лого+название, тип/сезон, «122 past · 38 upcoming», sync-статус, Switch, меню `…` с «Sync now», «Set season», «View matches»).

### 2.2 Каталог провайдера (tab «Catalog»)
```
┌ Sport  (• Football ○ Basketball)   Country [ England     ]   Name [ prem… ]   Type ▾   [ Search ] ┐
│ Results — 12  ·  1 request to the provider                                                          │
├────┬──────────────────────────┬─────────┬────────┬────────────┬───────────────────────┤
│ ▣  │ Premier League           │ League  │ 2026-27│ England    │ [ Tracked ✓ ] [Untrack]│
│ ▣  │ EFL Cup                  │ Cup     │ 2026-27│ England    │ [ Track ]              │
└────┴──────────────────────────┴─────────┴────────┴────────────┴───────────────────────┘
```
- Sport обязателен; Name — 3–60 символов (inline «Enter at least 3 characters»; до этого «Search» disabled), Country ≤ 60. Поиск — **только по кнопке/Enter** (каждый поиск = 1 запрос квоты), рядом подпись «Each search uses 1 API request.» Без автопоиска при вводе.
- Состояния: до поиска — EmptyState «Search the provider's catalog» / «Pick a sport and add a country or name.»; loading — skeleton 5 строк; `truncated` — alert info «Showing the first 200 results. Narrow your search.»; пусто — «Nothing found» + совет изменить фильтры; ошибка — 502 «provider didn't respond» + Retry, 429 — «API quota used up for today».
- Кнопка **Track** (primary compact) → `loading` → строка становится «Tracked ✓» (success, иконка+текст) + кнопка «Untrack» (ghost). Если соревнование есть в БД, но выключено — «Not tracked» + «Track» (без запроса). После Track — toast «Tracking {name}. Matches arrive with the next daily import, or sync now.» + ссылка «Sync now». 404 при Track — «The provider doesn't know this competition.».

### 2.3 Смена сезона
Dialog «Season for {name}»: Input (placeholder `2026-2027`), подсказка «Used by the daily import. Change it when a new season starts.», Save. Невалидный формат — inline `validation`. Без изменений — Save disabled.

### 2.4 `QuotaMeter` (новый компонент, индикатор расхода квоты)
Пропсы: `provider`, `requests`, `budget`, `reserve`, `remainingReported?`, `exhausted`, `reserveOnly`. Вид: подпись провайдера (читаемая: «Football API» / «Basketball API» / «Test data» для `fake`) · `requests / budget` (`tabular-nums`) · горизонтальная шкала на линиях (radius 0, высота 8 px): заливка лаймом до `budget − reserve`, **штрихованный сегмент** резерва справа, сверху текст «{left} left». Пороги (цвет + иконка + текст, не только цвет): обычный — лайм; `≥80 %` — warning «Running low»; `reserveOnly` — warning «Only live results are updating — catalog and syncs are paused»; `exhausted` — danger «Quota used up for today». Сброс — «Resets at 00:00 UTC» (tooltip). Компактный вариант (в шапке раздела): одна строка текст + тонкая шкала 64 px, суммарно по провайдерам худший статус; клик → Competitions. Доступность: `role=meter` с `aria-valuenow/max`, значения текстом.
Режим `days=7` — не рисуем в MVP (в контракте есть, макет не вводит); данные сегодняшнего дня достаточно.

### 2.5 Провайдер не зарегистрирован (production без ключа) и квота
`usage`/`catalog` → 404: вместо `QuotaMeter` и каталога — Alert info «Sports data provider isn't connected. You can still add matches manually.» + CTA «New match». Вкладка Catalog скрыта, кнопки Sync/Resync/Track disabled с тем же пояснением. Список отслеживаемых (из БД) остаётся читаемым.

## 3. Карточка матча `/admin/matches/[id]`
Desktop (≥lg): две колонки на линиях (основная 2/3 + боковая 1/3), заголовок на всю ширину. Mobile: одна колонка, секции — свёрнутые `Accordion` (Overview раскрыт; Provider data, Used in, Pick split, History — по тапу), действия — sticky нижняя панель с «Actions ▾» (Sheet).
```
┌ ‹ Matches   Premier League · Matchday 17 · Emirates Stadium                    [ Actions ▾ ] ┐
│  (●) ARSENAL      2 : 1      CHELSEA (●)         ● Live    Provider                         │
│  Kick-off  12 Dec 2026 15:00 UTC   ·  Was 11 Dec 2026 20:00 UTC (moved)                    │
│  Result  1 (Arsenal wins)   ·   Edited by admin@… on 12 Dec 18:02 UTC [ Resync to release ] │
│  ! Result overdue — started 3 h 10 min ago, no result.                    ← причины очереди │
├───────────────────────────────────────────────┬─────────────────────────────────────────────┤
│ Provider data                                 │ Used in                                     │
│  Status  Finished · Winner 1 · 2:1            │  Tournament  Spring Cup (Running)  →        │
│  Kick-off 12 Dec 15:00 · Synced 18:05 UTC     │  Round 3 · Pending · picks close 12 Dec 14:00│
│  Differs from this match:  Score (provider 2:1│  [ Remove from round ] (в конструкторе)     │
│  vs yours 1:0)                                │ Pick split (counted picks: 128)             │
│                                               │  1 ▮▮▮▮▮▮▯▯  62 %  (79)                     │
│                                               │  X ▮▮▯▯▯▯▯▯  21 %  (27)                     │
│                                               │  2 ▮▮▯▯▯▯▯▯  17 %  (22)  · 96 with score    │
│                                               │  + 14 picks no longer counted               │
├───────────────────────────────────────────────┴─────────────────────────────────────────────┤
│ History                                              Filter: All | Admin | Sync              │
│  18:02  Admin   admin@…   Result set  1 · 2:1                                               │
│  17:10  Sync    Updated   status SCHEDULED → LIVE   (trigger: live sync)                     │
│  09:00  Sync    Created                                                                      │
└─────────────────────────────────────────────────────────────────────────────────────────────┘
```
Блоки:
1. **Шапка**: команды с `TeamLogo` 48 px, счёт `num-md` (`—` без результата), `StatusBadge`, бейдж источника `Provider` / `Manual` (`label-data`), время UTC; «Was {originalStartsAt}» — только если отличается; «Result: 1 / X / 2» (текст + название команды; X — «Draw»; баскетбол без X — не показываем Draw ни в тексте, ни в действиях); «Edited by {email} · {time}» + кнопка «Resync to release» (открывает Resync-диалог с отмеченным `releaseOverride`).
2. **Причины очереди**: список `Alert` warning/danger по `attentionReasons` — фраза + что сделать («Set the result, or resync from the provider.»). Нет причин — блок отсутствует.
3. **Provider data** (`providerSnapshot`): статус, время, исход, счёт, «Synced {time}»; расхождения с матчем подсвечены строкой «Differs: Score — provider 2:1, this match 1:0» (текст, не цвет). `null` (ручной матч или не синкался) → «No provider data yet.» / для Manual «This match is managed by hand.»; `provider/externalId` — mono, copy, в раскрывающейся «Technical» (muted).
4. **Used in**: турнир (ссылка, `StatusBadge`), раунд «Round {index} · {status} · picks close {lockAt}», чип «Needs your decision» при `needsAdminDecision`; свободный — EmptyState-строка «Not in a round» + кнопка «Add to round».
5. **Pick split**: три горизонтальные шкалы (1 / X / 2, X не рисуется для баскетбола) с числом и % (`tabular-nums`), «{total} counted picks · {withSkillScore} with a score guess», «+{excluded} no longer counted» (tooltip: «Picks from after this match left the round.»). Без раунда — «No picks yet — this match isn't in a round.» Имён игроков нет (контракт). Все нули при раунде — «No picks yet.».
6. **History**: таймлайн по линиям, новые сверху, ≤100 («Showing the latest 100»). Строка: время UTC · источник (`Admin` / `Sync`, иконка+текст) · действие человеческим текстом · актор (admin) / тригер (sync) · раскрытие «Details» для `meta`/`changes` в виде «поле: было → стало» (**не** сырой JSON, AGENTS.md §9). Фильтр All/Admin/Sync. Empty: «No changes recorded.»

**Действия** (меню `Actions ▾`; на ≥lg — кнопки `Add to round` (secondary), `Move time` (outline) и `…`):
| Действие | UI | Условия disabled (tooltip) |
|---|---|---|
| Add to round | Sheet «Add to a round»: Select турнира (подходящий sport) → Select раунда `PENDING` → предпросмотр «3 of 5 matches» → Add. Либо «Create new round» → Round builder (§5) | матч `CANCELLED`/`FINISHED` («Cancelled or finished matches can't be added»); уже в раунде («Already in Round 3») |
| Move time | Dialog: datetime UTC, предпросмотр «15:00 → 16:30», для `source=Provider` предупреждение про override; если матч в раунде и новое время раньше `lockAt` → inline «Picks close at {lockAt}, which is after this kick-off. Move the round's close time first.» + ссылка в турнир (`LOCK_AFTER_KICKOFF`). Время в прошлом допустимо с пометкой «Use this to correct the real kick-off time.» | статус не `SCHEDULED` («Only scheduled matches can be moved»); раунд `SETTLED`/турнир `FINISHED` («This round is settled and can't be edited») |
| Cancel | `AlertDialog` как в §1.5; в активном раунде добавляем строку «This match is in Round 3. It will count as cancelled for that round.» | уже `CANCELLED` |
| Set result (override) | как в `admin.md` §3: статус, исход 1/X/2 (X disabled для баскетбола + `drawUnavailable`), счёт; подпись «Manual result — sync won't overwrite it»; для `SETTLED`-раунда — усиленный `AlertDialog` (Gate 4, ручной override) | `CANCELLED` — разрешено только через «Resync» (подсказка) |
| Resync | Dialog: «Fetch the latest data from the provider» + чекбокс «Release my manual edits» (выкл по умолчанию); результат — Alert по `outcome`: Updated / Already up to date / «Kept your edit — only the provider data was refreshed» / «Locked — this round is settled» / «The provider doesn't have this match» | Manual/без `provider` («This match isn't from the provider» — `MATCH_NOT_FROM_PROVIDER`); квота (`exhausted`) |
Любая мутация: loading на кнопке → toast + обновление карточки и истории; ошибки — через `errors.codes` inline в диалоге (диалог не закрывается).

Состояния страницы: loading — skeleton блоков; 404 — «Match not found» + «Back to matches»; error — `ErrorState`. Матч в `SETTLED`-раунде — read-only баннер «This match belongs to a settled round. Results can only change through Set result.».

## 4. Needs attention `/admin/matches/attention`
```
┌ 3 matches need attention                              [ All 3 ] [ Overdue 1 ] [ Postponed 1 ] [ Differs 1 ] [ Cancelled in round 0 ] [ Needs decision 1 ]
├──────────────┬──────────────────────────┬──────────────────────────────┬───────────────────────────┬──────────────┤
│ 12 Dec 12:00 │ Lakers vs Celtics        │ ! Result overdue · started   │ Spring Cup · Round 3      │ [Set result] │
│              │ NBA                      │   3 h 10 min ago             │ picks closed              │ [Resync]  …  │
│ 13 Dec 20:00 │ Roma vs Lazio            │ ! Postponed by provider      │ Not in a round            │ [Move time]  │
│ 12 Dec 18:00 │ Ajax vs PSV              │ ! Differs from provider      │ Spring Cup · Round 2      │ [Resync…]    │
│              │                          │  Provider: 2:1, yours: 1:0   │                           │              │
└──────────────┴──────────────────────────┴──────────────────────────────┴───────────────────────────┴──────────────┘
```
- Верх: сводка из `attention/summary` — `total` и чипы-фильтры по причинам со счётчиками (чип с 0 приглушён и не скрыт; клик фильтрует клиентски по `attentionReasons`, URL `?reason=`). Матч с двумя причинами показывается **один раз** со всеми причинами (несколько строк-бейджей) — счётчики по причинам могут давать сумму больше `total` (подсказка под сводкой: «A match with several issues is counted once in the total.»).
- Порядок — ближайшие по времени первыми (как в API). Причина = иконка (Clock / Pause / GitCompare / Ban / Gavel) + текст + уточнение (сколько прошло, что сообщает провайдер). Каждая причина предлагает **основное действие** в строке (`primary compact`), остальные — в `…`:
| Причина | Основное действие | Дополнительно |
|---|---|---|
| `RESULT_OVERDUE` («Result overdue») | Set result | Resync, Cancel |
| `PROVIDER_POSTPONED` («Postponed by provider») | Move time | Cancel, Resync |
| `PROVIDER_MISMATCH` («Differs from provider») | Resync (диалог с `releaseOverride`, показывает «Provider says X, this match says Y») | Set result, Cancel |
| `CANCELLED_IN_ACTIVE_ROUND` («Cancelled in an active round») | Open round (в турнир) | Resync with release, Set result |
| `ROUND_NEEDS_DECISION` («Round needs your decision») | Open round (`Postpone` / `Move time` решение — в Tournaments §2) | Open match |
- Пункт **исчезает сам**, когда условие снято (нет «скрыть/пометить прочитанным»). После действия — строка плавно удаляется только после refetch; если условие осталось — остаётся с обновлённой причиной. Подпись внизу: «Items leave this list when the problem is resolved.»
- **Empty (хороший)**: иконка check + «All clear» + «No matches need your attention right now.» (success-акцент только на иконке). Loading — skeleton 5 строк; error — `ErrorState` на таблицу, счётчики в табе показывают «—» при ошибке summary. Таб показывает счётчик; в Dashboard карточка «Pending Results» ссылается сюда.
- Mobile: карточка-строка — время+команды, причины (бейджи-строки), основное действие кнопкой на всю ширину, `…` для остального. Bulk здесь не показываем (действия контекстные).

## 5. Конструктор раунда (Sheet «Build a round»)
Открывается из bulk-bar (1–5 выбранных) или «Add to round» на карточке. Desktop: `Sheet` справа 560 px; mobile: полноэкранный `Sheet` с sticky-кнопкой внизу.
```
┌ Build a round                                                                      × ┐
│ Tournament  [ Spring Cup (Running) ▾ ]       Sport: Football (from tournament)         │
│ Mode        (• New round  ○ Add to an existing round)                                  │
│ ─ New round ───────────────────────────────────────────────────────────────────────── │
│ Round number  [ 4 ]  (next free)          Picks close (UTC) [ 12 Dec 2026 14:00 ]      │
│               Defaults to the earliest kick-off. Must be before it and in the future.  │
│ ─ Matches  3 of 5 ──────────────────────────────────────────────────────────────────── │
│ ≡ 12 Dec 15:00  Arsenal – Chelsea     PL        ✓ Ready                    [ Remove ]  │
│ ≡ 12 Dec 17:30  Roma – Lazio          Serie A   ✕ Different sport          [ Remove ]  │
│ ≡ 13 Dec 12:00  Ajax – PSV            Eredivisie! Already in Round 2        [ Remove ]  │
│ [ + Add another match ]   (возврат в таблицу с сохранением выбора)                      │
│                                                                                        │
│  Summary: 3 matches · earliest kick-off 12 Dec 15:00 · picks close 12 Dec 14:00        │
│ [ Cancel ]                                                      [ Create round (3) ]   │
└────────────────────────────────────────────────────────────────────────────────────────┘
```
- **Выбор матчей**: счётчик «{n} of 5 selected»; 6-й матч не добавляется (кнопка/чекбокс disabled + «Up to 5 matches per round»). Порядок строк = время (сортировка авто; drag-and-drop **не** нужен, порядок в раунде значения не имеет). Каждая строка — `Remove`.
- **Клиентская подсветка проблем (только подсказки; источник правды — сервер, ответ 422/409 маппится на строки)**: вид спорта не совпадает с турниром (`SPORT_MISMATCH`), матч отменён/завершён (`MATCH_NOT_PREDICTABLE`), уже в другом раунде (`MATCH_IN_OTHER_ROUND`, ссылка «Open Round 2»), `lockAt` позже самого раннего `startsAt` (`LOCK_AFTER_KICKOFF`: inline у поля `Picks close`), `lockAt` в прошлом (`LOCK_IN_PAST`), номер занят (`ROUND_INDEX_TAKEN`: inline у номера, «Round 4 already exists in this tournament. Choose another number.»), турнир `FINISHED` (`ROUND_NOT_EDITABLE`: турнир не выбирается — disabled «Finished tournaments can't be changed»). Проблемная строка — иконка + текст + `Remove`; кнопка «Create round» disabled, пока есть блокирующие проблемы (предупреждение «Fix or remove 2 matches to continue»).
- **Режим «Add to an existing round»**: Select раунда (только `PENDING`: «Round 3 · picks close 12 Dec 14:00 · 2 of 5 matches»); счётчик показывает «2 + 3 = 5 of 5»; превышение → «This round would have more than 5 matches. Remove {n}.» (`ROUND_MATCH_LIMIT`); матчи, уже входящие в раунд, — «Already in this round» (будут проигнорированы). Кнопка «Add {n} matches». Нет `PENDING`-раундов — «No open rounds in this tournament. Create a new one.» (переключает режим).
- **Атомарность** — явная подпись под кнопкой: «All or nothing: if one match can't be added, nothing changes.» После успеха: toast «Round 4 created with 3 matches.» + ссылка «Open tournament»; bulk-выбор очищается. Ошибки — `Alert` danger над кнопками с человеческим текстом `errors.codes`.
- Состояния: турниров нет — «No tournaments to add matches to» + «Create a tournament»; все турниры `FINISHED` — то же с пояснением; 0 матчей выбрано — «Choose at least one match.»; loading турниров — skeleton; offline — кнопка disabled.

## 6. Компоненты (shadcn/ui + новые тонкие обёртки)
Все — radius 0, токены `DESIGN.md` §2, один лайм-акцент, без теней/градиентов; новые компоненты — только композиция существующих примитивов.
| Компонент | Основа | Где / вариации |
|---|---|---|
| `MatchTable` / `MatchRowCard` | `table` / `LineGrid` | §1.1 / §1.4; пропсы: `selectable`, `showCompetition`, `attentionReasons` |
| `MatchFilters` | `input, select, toggle-group, popover, sheet` | §1.2; состояние в URL |
| `DayCalendar` | `LineGrid/GridCell` | §1.3 |
| `BulkBar` | sticky `div` + `button` | §1.5 |
| `BulkResultDialog` | `dialog, table` | §1.5 |
| `CompetitionRow` / `CompetitionCard` | `table`, `switch`, `button` | §2.1 |
| `CatalogSearch` / `CatalogRow` | `form, select, input, table` | §2.2 |
| `QuotaMeter` | `div[role=meter]` + `tooltip` | §2.4; варианты `full`, `compact` |
| `AttentionReasonBadge` | `badge` (warning/danger) | иконка + текст; 5 типов (§4) |
| `MatchHeader` | `LineGrid` | §3 |
| `PickSplit` | `progress`-подобные шкалы | §3; X скрыт для баскетбола |
| `MatchHistory` | список на линиях + `collapsible` | §3 |
| `RoundBuilderSheet` | `sheet, select, radio-group, input` | §5 |
| `RoundBuilderMatchRow` | `GridRow` | §5; состояния `ready` / `problem` |
| `FieldDiff` | текст «поле: было → стало» | история, расхождения провайдера |
Иконки Lucide: `Trophy` (соревнования), `Search`, `RefreshCw` (sync), `Clock` (overdue), `Pause` (postponed), `GitCompare` (mismatch), `Ban` (cancelled), `Gavel`/`Scale` (decision), `CalendarDays`, `ListChecks`, `CheckCircle2` (all clear). Эмодзи не используем.

## 7. Состояния «дедлайн / выбыл» в контексте админки
Админка не показывает игровые экраны, но учитывает их влияние: раунд `LOCKED` — перенос матча раньше `lockAt` запрещён (inline-подсказки §3, §5); раунд `SETTLED` — матч read-only с усиленным подтверждением override; в «Pick split» нет имён игроков (контракт) — не придумываем списки выбывших.

## 8. Доступность и язык
- Каждая таблица — `caption` (sr-only), строки `tabindex`-доступны, «выбрать всё» — `aria-label`; bulk-bar — `role=region`, `aria-live=polite` для счётчика «3 selected».
- Время всегда с «UTC»; даты — формат через `Intl` (`format.dateTime`) в next-intl, не вручную; числа — `format.number`.
- Статус/причина/квота — иконка + текст (не только цвет); `QuotaMeter` — `role=meter`; Switch Tracked — `aria-label` «Track {name}».
- Все строки — ключи `admin.matchCenter.*` (+ существующие `admin.matches.*`, `status.*`, `errors.codes`); ICU plural для счётчиков; запас ширины +30 %.
- Touch-цели ≥ 44 px; bulk-bar не перекрывает последнюю строку (отступ снизу у списка).

## 9. Новые коды ошибок → тексты
Для кодов GGG-117, которых нет в `errors.codes`, добавлены ключи `admin.matchCenter.errors.*` (`PROVIDER_QUOTA_EXHAUSTED`, `COMPETITION_SEASON_UNKNOWN`, `MATCH_NOT_RESCHEDULABLE`, `MATCH_NOT_FROM_PROVIDER`, `ROUND_MATCH_LIMIT`). Frontend Coder переносит их в общую карту `errors.codes` при интеграции; остальные коды — существующие.

## 10. Открытые вопросы (не блокируют)
- Тариф API-Sports и дневной бюджет (SPEC §10, вопрос Owner): макет `QuotaMeter` рассчитан на любые значения; на 100/20 предупреждение «Running low» сработает на 80 запросах.
- Часовой пояс «вида по дням» — UTC (дефолт); локальный пояс — v2.
- Pick split показывает только распределение 1/X/2 (по контракту); отдельной аналитики по игрокам нет.
