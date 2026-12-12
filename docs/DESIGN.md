# docs/DESIGN.md — дизайн-система LastPick

Владелец: UI/UX Designer. Источники: `AGENTS.md`, `SPEC.md` §3, §4, §7. Артефакты: `design/tokens.json`, `design/tailwind-preset.ts`, `design/logo-wordmark.svg`, `design/screens/*.md` (Match Center — `design/screens/admin-match-center.md`; сетка турнира и live — `design/screens/player-live-grid.md`; мастер турнира и прогресс раундов — `design/screens/admin-tournament-wizard.md`).
Дизайн не меняет бизнес-логику, API и схему БД. Дизайн, тексты и название — новые, не копируют Išlikimas.

## 1. Бренд
- **Название:** LastPick. Идея: «последний, кто остался» — выбывание, где каждый выбор имеет вес.
- **Логотип:** вордмарк `Last` (белый) + `Pick` (лайм) и значок-«мишень» (кольцо + точка = последний выбор). Файл `design/logo-wordmark.svg`. Минимальная ширина 96 px; на светлом фоне — `#0E0E0E` + `#95D000`.
- **Тон текстов:** короткий, спокойный, уверенный, без азарта и «денежной» лексики. Это бесплатная игра: не используем «ставка», «bet», «deposit», «win money». Говорим: «pick», «round», «survive», «prize from LastPick». Обращение на «you». Ошибки — без вины пользователя и с понятным следующим шагом.
  - ✅ «Your pick is in. Good luck.» ❌ «Bet placed!»
  - ✅ «You're out this round. Check the leaderboard.» ❌ «You lost.»
- **Free-to-play всегда видно:** в футере и на Rules — «Free to play. No purchases. Prizes are provided by LastPick.»
- **Язык:** только `en`, но все строки — ключи next-intl (§9 ниже). Не хардкодить текст в компонентах, не делать ширину «впритык» под английский (запас +30 % для будущих языков).

## 2. Цвет (GGG-92: референс Olympiq — графит, линии, один лайм)
Тёмная тема — единственная (`:root`); светлой темы и переключателя нет. Источник: `docs/design/tokens.json`; CSS-переменные — `apps/web/app/globals.css`. **Удалено относительно GGG-84:** `gold`, `glow`, `line-strong`, `dim`, `.light`, все градиенты, старые `#07080A / #C8F53B`.

### 2.1 Поверхности, линии, текст
| Токен | Значение | Tailwind | Назначение |
|---|---|---|---|
| bg | #0E0E0E | `bg-background` | Фон страницы, шапка, вторичные кнопки |
| surface | #1B1B1B | `bg-card` / `bg-muted` / `bg-popover` | Панели, поля, диалоги, строки таблиц |
| olive | #212514 | `bg-olive` / `bg-accent` | Hover, выбранная строка/пункт |
| line | #3B3B3B, 1px | `border` / `border-line` | **Линии сетки** — разделители ячеек, рамки панелей |
| input | #737373 | `border-input` | Граница интерактивных полей (≥3:1, WCAG 1.4.11); `line` для полей слишком тусклая |
| foreground | #FFFFFF | `text-foreground` | Основной текст |
| muted | #8F8F8F | `text-muted-foreground` | Вторичный текст |

### 2.2 Акцент (один)
- **Лайм #C7F849** = `--primary`/`--ring`; текст на лайме **#0E0E0E**; hover **#95D000** (`bg-primary-hover`). Применение: основной CTA, «Sign in» в шапке, активный пункт навигации, выбранный исход, WINNER, акцентная точка H1, крупные цифры шагов, призовой пул, фокус.
- Призовой пул — лайм **или** белый. Gold, glow, градиенты и тени не используются нигде.

### 2.3 Семантика (только для статусов игры, сдержанно)
success #5BD08A (ALIVE, PAID, LIVE), danger #FF6B66 (ELIMINATED, ошибки), warning #E8B04B (дедлайн <1 ч, PENDING), info #8EB4E3 (offline-баннер). Цвет статуса — только тонкая рамка/точка и текст на фоне поверхности (бейдж без заливки); статус никогда не передаётся одним цветом: иконка/точка + текст. LIVE — статичный бейдж.

### 2.4 Контраст WCAG AA (формула WCAG 2.1, проверено скриптом)
| Пара | Контраст | Норма |
|---|---|---|
| белый на bg / surface / olive | 19.3 / 17.2 / 15.7 | AAA |
| muted #8F8F8F на bg / surface / olive | 6.0 / 5.3 / 4.8 | AA |
| лайм на bg / olive | 15.6 / 12.7 | AAA |
| #0E0E0E на лайме / на hover #95D000 | 15.6 / 10.4 | AAA |
| danger #FF6B66 на bg / surface | 6.9 / 6.2 | AA |
| success #5BD08A на bg / surface | 10.0 / 8.9 | AAA |
| warning #E8B04B на bg | 9.9 | AAA |
| info #8EB4E3 на bg | 9.0 | AAA |
| input #737373 на bg / surface | 4.1 / 3.6 | non-text ≥3:1 |
| line #3B3B3B на bg | 1.7 | **только декор** (разделители; границы полей — `input`) |
Фокус: кольцо 2 px лайм + offset 2 px `--background` (в шапке — `ring-inset` белое).

## 3. Типографика
- **Inter** через `next/font/google` с осью `opsz` (`axes: ['opsz']`, `font-optical-sizing: auto`) — на крупных кеглях это «Inter Display», на мелких — обычный Inter. Один шрифт; запасной — system-ui. Системный моно — только ID, IP, адреса кошельков, аудит-лог.
- Шкала Olympiq: **H1 90/90 700** (`text-display`, на mobile `clamp` от 44 px), **H2 52/52 700** (`text-h2`, от 32 px), **body 20/30 500** (`text-body-lg`, на mobile 18 px), навигация 16/600, кнопки 18/600 (16 px на <sm), без uppercase.
- H1 заканчивается лаймовой точкой: `<span class="text-primary">.</span>`.
- **Числа** (таймеры, призы, счётчики, места, номера шагов) — `tabular-nums` (класс `num-display` / `text-num-md` 48 / `text-num-xl` 120).
- **Метки данных** (`.label-data`, `<DataLabel>`): uppercase 14/600, tracking 2.8px — **только реальные данные**: дата, вид спорта, статус турнира. Не для декоративных «бровей» над заголовками.
- Минимум текста на mobile — 14 px; поля ввода — 16 px.

## 4. Сетка линий, формы, отступы
- **Радиус 0** у кнопок, панелей, полей, диалогов, табов, бейджей. Исключение — круглые аватары и точки статуса (`rounded-full`). Тени отсутствуют; иерархию дают линии и светлота поверхности.
- **Сетка линий** (`components/ui/grid.tsx`): `LineGrid` (рамка border-t/l) → `GridCell` (border-r/b, padding 20/32) и `GridRow` (строка списка; на mobile — столбец). Рамка страницы 1200 px с `border-x`; шапка и футер лежат на тех же линиях. Нет карточек в карточках: вложенность — ячейка → текст.
- Padding кнопок ≈ 14×30 (desktop), 12×20 (mobile); высота 46 px (`min-h-button`), touch-цели ≥ 44 px.
- Сетка 4 px; отступ контейнера: 16 px (mobile), 24 px (md+).
- z-index: контент 0, sticky-шапка/таб-бар 40, dropdown 50, модалка 60, toast 70.

## 5. Брейкпоинты и каркас (mobile-first)
`base` 0–479 (проектируем здесь), `sm` 480, `md` 768, `lg` 1024, `xl` 1280. Рамка контента max 1200 px; колонка текста игрока ≤768 px.
- **Шапка** (64 px, на линиях): логотип слева | Tournaments · Leaderboard · Rules (≥md; <md — нижний таб-бар) | справа **лаймовый «Sign in» во всю высоту шапки** (гость) или квадрат-аватар 64×64 с инициалом (залогиненный → `/profile`, активный = лайм). Красной точки «NEXT» нет. Challenges не показываем (Phase 2).
- **Футер** на линиях: ячейка «вордмарк + «18+ Free to play. No purchases. Prizes are provided by LastPick.»» и ячейка ссылок (Rules; Support/Telegram — только если заданы `NEXT_PUBLIC_SUPPORT_URL` / `NEXT_PUBLIC_TELEGRAM_URL`).
- Админка: отдельная тема `.admin-theme` («Command Deck», GGG-157): `docs/design/admin-tokens.json`, `screens/admin.md` v2; токены игрока в админке не действуют.

## 6. Компоненты shadcn/ui
Базовые: `button, card, badge, input, label, form, select, tabs, table, dialog, alert-dialog, sheet, dropdown-menu, toast (sonner), skeleton, alert, switch, tooltip, avatar, progress, separator, pagination` — все с radius 0 и токенами §2 автоматически.
| Компонент | Основа | Варианты / состояния |
|---|---|---|
| `Wordmark` | svg + текст | `Last` белый + `Pick` лайм, значок-мишень |
| `Button` | cva | `default` (лайм + #0E0E0E, hover #95D000), `secondary` (bg + рамка 1px лайм + белый текст, hover olive), `outline` (рамка line), `ghost`, `destructive`, `link` |
| `Badge` | cva | `success/danger/warning/info/winner` — плоские, radius 0, рамка + текст; `LiveBadge` статичный |
| `LineGrid / GridCell / GridRow / DataLabel` | div/span | см. §4 |
| `Table` | table | строки на линиях, hover olive, заголовок — `label-data` только для реальных колонок данных |
| `Tabs` | Radix | активный — лайм-подчёркивание/текст, без пилюль |
| `Dialog` | Radix | прямоугольная панель на surface с рамкой line; оверлей затемнённый `bg-background/80` (без blur) |
| `PlayerShell` / `SiteFooter` | layout | см. §5 |
| `LockTimer` / `Countdown` | tabular-nums | `>1h` muted, `<1h` warning, `<5m` danger (без пульса), `locked` «Picks closed» |
| `PickToggle` | radio-group | 1 / X / 2, ≥56 px; X не рендерится при BASKETBALL; selected = лаймовая заливка/рамка 1px, без glow |
| `ScoreInput`, `WalletField`, `TeamLogo`, `RoundResultPanel`, `LeaderboardRow`, `PayoutStatus`, `OfflineBanner`, `ErrorState`, `EmptyState`, `Admin*` | — | как раньше, на новых токенах; детали — `screens/*.md` |

**Удалено:** `Pill` («Season 1»-пилюля), `Badge variant="gold"`, glow-состояния, `hero-bg.webp` (градиентный ассет прежнего стиля).

### 6.1 Карта состояний MatchPickCard
`idle` → `selected` → `saving` → `accepted` («Pick saved») → `error` (inline + retry) → `locked` («Picks closed», readonly) → `result` (✔ / ✘ / — отменён).

## 7. Общие правила состояний (для каждого экрана)
| Состояние | Правило |
|---|---|
| Loading | Skeleton по форме контента (не спиннер на весь экран); `aria-busy`; задержка показа 150 мс, чтобы не мигало |
| Empty | Иконка + 1 строка «что это» + 1 строка «что делать» + (CTA) |
| Error | `Alert` danger/`ErrorState`: человеческий текст + «Try again»; не показываем коды/стектрейсы; для кодов контракта — таблица в §8 |
| Offline | Sticky `OfflineBanner` («You're offline. Picks can't be saved until you're back.»), все мутирующие кнопки disabled, кеш последнего ответа читаем |
| Deadline passed | Кнопки disabled, `LockTimer` = «Picks closed», на сервере всё равно 409/403 → показать «Picks closed» и обновить данные |
| Eliminated | Нейтрально-тёплый экран (danger-акцент минимальный), CTA «See leaderboard»; никаких «you lost»-формулировок |
| Banned | Alert danger «Your account can't submit picks.»; данные видны, формы disabled |

## 8. Соответствие кодов ошибок контракта и UI-текстов
Коды из `API_CONTRACT.md` §Errors маппятся на ключи `errors.*` (напр. `INVALID_STATUS_TRANSITION` → `errors.invalidTransition`, `ALREADY_PAID` → `errors.alreadyPaid`, `PAYOUT_USER_BANNED` → `errors.payoutUserBanned`). Остальные 4xx/5xx — `errors.generic`. Frontend Coder сверяет список с актуальным контрактом; дизайн новых кодов не вводит.

## 9. Ключи next-intl (`messages/en.json`, неймспейсы)
Правило ключей: `namespace.screen.element`, camelCase; плейсхолдеры ICU (`{count}`), plural через ICU `{count, plural, one {# match} other {# matches}}`.
| Namespace | Содержимое |
|---|---|
| `common` | `appName`, `tagline`, `loading`, `retry`, `cancel`, `save`, `saved`, `close`, `back`, `confirm`, `yes`, `no`, `freeToPlay`, `offline`, `online`, `copy`, `copied`, `optional`, `search`, `filter`, `clear`, `noResults` |
| `nav` | `tournaments`, `leaderboard`, `rules`, `profile`, `signIn`, `signOut`, `admin`, `menu` |
| `auth` | `signInTitle`, `continueWithEmail`, `continueWithGoogle`, `continueWithTelegram`, `emailLabel`, `invalidEmail`, `signInError` |
| `status` | `alive`, `eliminated`, `winner`, `pending`, `paid`, `live`, `cancelled`, `banned`, `open`, `running`, `finished`, `draft`, `scheduled`, `locked`, `settled` |
| `sport` | `football`, `basketball` |
| `tournaments` | `title`, `subtitle`, `prizePool`, `stillIn`, `currentRound`, `lockIn`, `join`, `joined`, `joinError`, `view`, `starts`, `ended`, `emptyTitle`, `emptyBody`, `errorTitle`, `errorBody`, `alreadyInTournament` |
| `predict` | `title`, `round`, `picksCloseIn`, `home`, `draw`, `away`, `pickLabel`, `scoreLabel`, `scoreHint`, `scorePlaceholder`, `scoreInvalid`, `submit`, `update`, `accepted`, `deadlinePassed`, `eliminatedTitle`, `eliminatedBody`, `missingPicks`, `matchCancelled`, `result.correct`, `result.wrong`, `result.cancelled`, `emptyTitle`, `emptyBody`, `bannedBody`, `saveError`, `offlineBody` |
| `roundResult` | `survivedTitle`, `survivedBody`, `eliminatedTitle`, `eliminatedBody`, `cancelledTitle`, `cancelledBody`, `postponedTitle`, `postponedBody`, `winnerTitle`, `winnerBody`, `nextRound`, `seeLeaderboard`, `correctCount` |
| `leaderboard` | `title`, `rank`, `player`, `correct`, `rounds`, `exactScores`, `status`, `you`, `emptyTitle`, `emptyBody`, `errorTitle`, `scopeTournament` |
| `profile` | `title`, `email`, `noEmail`, `displayName`, `trackingLink`, `participation`, `walletTitle`, `walletLabel`, `walletHint`, `walletInvalid`, `walletSaved`, `payoutTitle`, `payoutNone`, `payoutPending`, `payoutPaid`, `payoutPaidOn`, `payoutBannedNote`, `errorTitle` |
| `rules` | `title`, `intro`, `howItWorks`, `rule1Title`…`rule8Title` и `rule1Body`…`rule8Body` (picks 1/X/2, слот 1–5 матчей, пропуск = выбытие, отмена не выбивает, баскетбол без X, skillScore = тайбрейк, free-to-play, призы вручную), `faqTitle` |
| `errors` | `generic`, `network`, `unauthorized`, `forbidden`, `notFound`, `locked`, `validation`, `invalidTransition`, `alreadyPaid`, `payoutUserBanned` |
| `legal` | `freeToPlayNotice`, `privacy`, `terms` |
| `admin.nav` | `dashboard`, `tournaments`, `matches`, `users`, `payouts`, `trackingLinks`, `auditLog` |
| `admin.dashboard` | `title`, `totalUsers`, `activeTournaments`, `todaysFixtures`, `pendingResults`, `errorTitle`, `emptyHint` |
| `admin.tournaments` | `title`, `new`, `edit`, `name`, `slug`, `sport`, `prizePool`, `startAt`, `endAt`, `status`, `rounds`, `addRound`, `roundIndex`, `lockAt`, `matchesInRound`, `maxFiveMatches`, `postpone`, `needsDecision`, `delete`, `deleteOnlyDraft`, `transition`, `emptyTitle` |
| `admin.matches` | `title`, `import`, `newManual`, `league`, `team1`, `team2`, `startDateTime`, `logo`, `uploadLogo`, `logoRules`, `source`, `sourceApi`, `sourceManual`, `cancel`, `cancelConfirm`, `override`, `overrideWinner`, `homeScore`, `awayScore`, `drawUnavailable`, `overriddenBy`, `unassigned`, `emptyTitle`, `syncNote` |
| `admin.matchCenter` | Match Center (GGG-119, `screens/admin-match-center.md`): `tabs`, `quota`, `filters`, `view`, `table`, `bulk`, `competitions`, `catalog`, `attention`, `card`, `actions`, `builder`, `errors` |
| `grid` / `outcome` / `live` / `picksView` / `explain` | Сетка турнира и live (GGG-166, `screens/player-live-grid.md` §7): раунды, фазы, исходы матчей, индикатор «updated N s ago», потеря связи, пики игроков, пояснения перенос/отмена/ничья |
| `admin.wizard` / `admin.confirm` / `admin.progress` | Мастер турнира, подтверждения опасных действий, прогресс раундов и settlement (GGG-166, `screens/admin-tournament-wizard.md` §4) |
| `admin.users` | `title`, `email`, `wallet`, `lastIp`, `deviceHash`, `multiAccount`, `multiAccountHint`, `ban`, `unban`, `banConfirm`, `unbanConfirm`, `banned`, `emptyTitle` |
| `admin.payouts` | `title`, `email`, `wallet`, `amount`, `status`, `markPaid`, `markPaidConfirm`, `alreadyPaid`, `bannedBlock`, `paidAt`, `emptyTitle`, `manualNote` |
| `admin.tracking` | `title`, `new`, `campaign`, `url`, `copyUrl`, `uniqueClicks`, `registrations`, `qualified`, `qualifiedHint`, `funnel`, `emptyTitle` |
| `admin.audit` | `title`, `actor`, `action`, `target`, `when`, `emptyTitle` |
| `admin.common` | `actions`, `filters`, `export`, `rowsPerPage`, `confirmTitle`, `irreversible` |

## 10. Доступность
WCAG 2.1 AA; ToggleGroup — `role=radiogroup` со стрелками; таймер — `role=timer`, `aria-live=off` (объявляем только пороги 1 ч / 5 мин / «closed» `aria-live=polite`); статусы — иконка + текст; `prefers-reduced-motion` отключает shimmer/skeleton-пульс; фокус всегда виден; формы — `label` + `aria-describedby` для ошибок; модалки — focus trap (Radix).

## 11. Открытые вопросы (⏳ Owner, влияют только на тексты/состояния, дизайн не блокируют)
- SPEC §9 п.10 — публичное имя в лидерборде и область (турнир/глобально): в макетах `displayName` с fallback на маскированный email, лидерборд по турниру.
- §9 п.1/2 — правило победителя и сумма выплаты: экран WINNER и PayoutStatus показывают `amount` как «Prize», без формулы.
- §9 п.3/4/5 — перенос раунда, override в SETTLED, смена прогноза: макеты содержат состояния `postponed` и «Update pick», детали текста уточнить после решения.
- Домен/OG-картинка/favicon — после решения Owner.

## 12. Аудит по UI-чеклисту (GGG-92, референс Olympiq)
Источник: gist «LLM UI Smells & How to Avoid Them» (birep). Сопоставлены: **Olympiq** (Framer-шаблон; палитру, типографику, ритм сетки, кнопки и строки переносим, тексты/изображения/код — нет), **старый прототип** (кубки; GGG-84) и **текущий `apps/web`** (после GGG-92).

| Пункт gist | Olympiq | Старый прототип / прежний `apps/web` | Решение |
|---|---|---|---|
| Motivation (градиенты, glow, рамки, тени) | Плоские поверхности, структура — линиями 1px, без теней и скруглений | Подсветка кубков, glass-кнопки, glow выбранного исхода, `shadow-sm` на карточках, gold | Убраны gold, glow, градиенты, тени, glass, blur (кроме затемнения оверлея). Структура — линии `#3B3B3B`; состояние — лаймовая рамка/заливка |
| Eyebrows (uppercase-«брови») | uppercase 14/600 / 2.8px — у дат и видов спорта (реальные данные) | Mono uppercase «PRIZE POOL», «HOW IT WORKS» | Метка `label-data` **только** для данных: дата, спорт, статус. Заголовки секций — обычные H2 (52/52). «Brow» над заголовком не делаем |
| Telemetry (фейковые пульс/бейджи) | Красная точка «NEXT» в шапке, счётчики | Пульс LIVE, пилюля «Season 1» с точкой, «New», «Resets daily» | Красная точка «NEXT» **не переносим**; `Pill` удалён; LIVE — статичный и только у реально идущего турнира; «New/Repeatable/Resets daily» не делаем |
| Leakage (тексты про стек/реализацию) | Нет | «No password needed.» | Не используем; тексты — про задачу игрока. Коды ошибок и имена полей в UI не показываем |
| Copy voice | Короткие утверждения | «Pick. Survive. Win.» | Новый копирайт LastPick в `messages/en.json`; кнопки — глаголы; без «elevate/unlock/seamless»; не копируем тексты шаблона |
| Containers (карточка в карточке, сетки метрик) | Ячейки сетки, одна вложенность | Сетка 4 карточек-метрик, стопка превью, `Card` вокруг каждой строки | `LineGrid/GridCell/GridRow`: ячейка → текст. Профиль: статистика в ячейках сетки, а не карточки. Стопка превью пика — **удалена** |
| Iconography | Минимум иконок, крупные цифры | Эмодзи в `player.md` | Только Lucide одной толщины, иконка — когда несёт смысл (навигация, статус). Эмодзи запрещены |
| Smell 4 (фиолетовый/aurora-градиент) | Один лайм на графите | lime + gold | Один акцент лайм `#C7F849`; семантика success/danger — сдержанная, только в статусах игры |
| Smell 7 (инструкции в disabled, слоганы) | — | Disabled-кнопки до чекбокса | Решение CTO сохраняется: кнопки активны, ошибка у чекбокса (`signin.md`) |
| Smell 8 («tasteful AI», тёплый serif) | Гротеск Inter Display, жёсткая сетка | — | Серифов и терракоты нет; Inter с `opsz` |
| Радиусы/формы | radius 0 | 8–16 px | `--radius: 0`; `rounded-*` обнуляются в preset; круг — только аватар/точка |
| Типографика | H1 90/90, H2 52/52, body 20/30, кнопки 18/600 | Inter 30–36 px | Шкала Olympiq + `clamp` для mobile; `tabular-nums` на числах |
| Контраст/доступность | Низкий контраст линий и muted на части блоков | gold/dim слабые | Все тексты ≥ AA (§2.4); границы полей — `#737373` (≥3:1); линия `#3B3B3B` только декор; фокус-кольцо лайм виден везде |
| Дубли («Free to play», «18+») | Повторов нет | Повторялись на главной/входе/профиле | «Free to play» в hero один раз + юр. строка футера; «18+» — футер и согласие во входе |
| **Лаймовые квадраты на пересечениях сетки** | Есть как декор | — | **Не делаем.** Нулевая функция, на mobile (1 колонка) пересечений нет — квадраты были бы шумом и требовали абсолютного позиционирования на каждой ячейке. Акцент живёт в точке H1, цифрах шагов и кнопках |

### Отклонения от референса
| Пункт | Что изменено | Почему |
|---|---|---|
| Красная точка «NEXT» | не переносим | Фейковая телеметрия, красный = danger |
| Фото hero | без фото (hero в ячейках сетки, `hero-bg.webp` удалён) | Нет собственного монохромного ассета; LCP — текст |
| Объём (CTO) | Level/EXP/LP, Achievements, Challenges, колокольчик не реализуются | MVP, AGENTS.md §9 |
| Выплаты | 100% ручные; UI показывает только статус PENDING/PAID | Решение Owner |

## 13. Аудит по UI-чеклисту: сетка турнира, live, мастер и прогресс (GGG-166)
Чеклист — gist «LLM UI Smells & How to Avoid Them» (birep), §4 «Quick Checklist» + Smell 1–8. Проверены экраны `screens/player-live-grid.md` (Olympiq) и `screens/admin-tournament-wizard.md` (Command Deck).

| Пункт чеклиста | Игрок: сетка/live | Админ: мастер/прогресс | Результат |
|---|---|---|---|
| **Motivation** (градиент/glow/анимация без смысла) | Градиентов, glow, теней, blur нет. Единственные «движения»: вращение иконки при реальном переподключении (процесс в полёте) и 1.5 с плоская подсветка ячейки, в которой данные реально изменились; оба отключаются `prefers-reduced-motion` | То же; подсветка строки — плоская заливка `raised`, рамка-выделение лайм 2 с — только после клика по действию, ведущему к полю | ✅ |
| **Eyebrows** (uppercase-«брови») | `DataLabel` (uppercase 14/600) — только `sport · status` турнира (реальные данные). Над H1/H2 «бровей» нет; заголовок раунда — обычный H2 | `.th-admin` 12/600 без uppercase; нумерация шагов — обычный текст в StepRail, не декоративные «01 //» | ✅ |
| **Telemetry** (пульсирующие точки, LIVE/SYNCED на статике) | `Live` — только у матча со `status = LIVE`, иконка статичная, без пульса; «Updated N s ago» — обычный текст (нормальное состояние не бейдж); бейдж-баннер только для исключения (потеря связи) | `Live` — статичная иконка `radio`; «synced HH:MM UTC» — текст topbar, реальное время синка; «Reconnecting/Connection lost» — только при проблеме. Пилюль «Ready!» нет: пустой список блокеров — просто текст «All checks passed.» | ✅ |
| **Leakage** (тексты про стек/реализацию/состояние сервера) | Нет «SSE», «polling», «worker», «snapshot», кодов `ON_HOLD`/`MATCH_MOVED` в UI; пояснения — про выживание игрока. Fallback SSE→polling молчаливый. Подпись «Score updates every few minutes» — про данные, а не про архитектуру | Тексты блокеров — про действие админа. Слово «worker» остаётся в двух подсказках (`LOCK_PENDING`: «Taking longer than 5 minutes — check the worker») — для админа это нужный операционный термин (SPEC §11.5 п.2, AGENTS.md: воркер закрывает приём); игроку не показывается | ✅ (осознанное исключение для админа) |
| **Copy voice** | Короткие утверждения «условие → смысл» (§5), без «elevate/unlock/seamless», без «bet/win money»; выбывание — «You’re out after round 3», не «you lost» | Кнопки — глаголы-действия («Publish», «Delete round», «Resync»); диалоги — последствия SPEC §11.4 п.6; нет слоганов | ✅ |
| **Containers** (карточка в карточке, сетки метрик) | Раунд → строка матча (`GridRow` на линиях), вложенность ячейка → текст; пояснения — строка `info`, не вложенная панель; метрик-плиток нет | Одна KPI-строка в ячейках (не 4 карточки); раунд — аккордеон на линиях; таблица внутри раскрытой строки без рамки-«карточки» | ✅ |
| **Iconography** | Только Lucide одной толщины (`check, x, ban, clock, calendar-clock, timer, lock, pause-circle, eye-off, radio, refresh-cw, wifi-off, info, hourglass, flag`), иконка = статус/действие; эмодзи нет | Lucide 14–16 (`alert-triangle, check, circle-dot, x-circle, pencil, radio, clock, ban, pause-circle`), эмодзи нет | ✅ |
| Smell 4 (фиолетовый/aurora) | Один лайм `#C7F849`; success/danger/warning — только в статусах игры | Лайм только у 1 основной кнопки, активного пункта, фокуса | ✅ |
| Smell 5 (fingernail-карточки) | Бейджи плоские, radius 0, без «язычков» | radius 3–6 px по admin-tokens, выступающих табов нет | ✅ |
| Smell 7 (инструкции в disabled, слоганы) | Кнопки прогноза не disabled «с инструкцией»: после `lockAt` — кнопка заменяется статусом «Picks closed» | Disabled `Publish` не содержит инструкции в подписи; причина — отдельным текстом «2 problems to fix» с `aria-describedby`. Это сознательно (SPEC §11.4: показать блокеры до публикации), а не инструкция-в-кнопке | ✅ |
| Smell 8 («tasteful AI»: serif, терракота) | Inter, графит, лайм | Inter, холодный нейтраль | ✅ |
| Простой текст | Нет технических кодов, имён полей, `holdReason`-констант | Коды контракта показываются переведённым текстом (SPEC §11.4 п.5); сырые коды в UI и `aria` не выводятся | ✅ |
| Копирование Olympiq/Išlikimas | Тексты и ассеты свои; структура «турнир → раунды → матчи» — из SPEC | Не применимо (админка Command Deck) | ✅ |

**Не-чеклист проверки:** контраст — все новые пары из §2.4 (info/warning/danger/success на bg/surface); цели касания ≥44 px (игрок) / ≥40 px (админ mobile); mobile 360 px проверен по макету (одна колонка, RoundTabs со скроллом); состояния loading/empty/error/offline/deadline-passed/eliminated/banned описаны для каждого экрана.
