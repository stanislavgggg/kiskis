# docs/DESIGN.md — дизайн-система LastPick

Владелец: UI/UX Designer. Источники: `AGENTS.md`, `SPEC.md` §3, §4, §7. Артефакты: `design/tokens.json`, `design/tailwind-preset.ts`, `design/logo-wordmark.svg`, `design/screens/*.md`.
Дизайн не меняет бизнес-логику, API и схему БД. Дизайн, тексты и название — новые, не копируют Išlikimas.

## 1. Бренд
- **Название:** LastPick. Идея: «последний, кто остался» — выбывание, где каждый выбор имеет вес.
- **Логотип:** вордмарк `Last` (светлый графит) + `Pick` (лайм) и значок-«мишень» (кольцо + заполненная точка = последний выбор). Файл `design/logo-wordmark.svg`. Минимальная ширина 96 px; охранное поле = высота точки; на светлом фоне — тёмный `Last` (`graphite-950`) и `lime-700` для `Pick`.
- **Тон текстов:** короткий, спокойный, уверенный, без азарта и «денежной» лексики. Это бесплатная игра: не используем «ставка», «bet», «deposit», «win money». Говорим: «pick», «round», «survive», «prize from LastPick». Обращение на «you». Ошибки — без вины пользователя и с понятным следующим шагом.
  - ✅ «Your pick is in. Good luck.» ❌ «Bet placed!»
  - ✅ «You're out this round. Check the leaderboard.» ❌ «You lost.»
- **Free-to-play всегда видно:** в футере и на Rules — «Free to play. No purchases. Prizes are provided by LastPick.»
- **Язык:** только `en`, но все строки — ключи next-intl (§9 ниже). Не хардкодить текст в компонентах, не делать ширину «впритык» под английский (запас +30 % для будущих языков).

## 2. Цвет (GGG-82.1: obsidian + один акцент)
Тёмная тема — по умолчанию (`:root`), светлая — опциональный `.light` (переключателя в MVP нет). Источник: `docs/design/tokens.json`; CSS-переменные — `apps/web/app/globals.css`.

### 2.1 Поверхности, линии, текст
| Токен | Значение | Tailwind | Назначение |
|---|---|---|---|
| bg | #07080A | `bg-background` | Фон страницы |
| surface-1 | #111318 | `bg-card` | Карточки, шапка |
| surface-2 | #161920 | `bg-secondary` / `bg-muted` / `bg-popover` | Поля, вторичные кнопки, popover |
| surface-3 | #1C2028 | `bg-accent` | Hover, выбранная строка |
| line | rgba(255,255,255,.07) | `border` / `border-line` | Декоративные разделители/границы карточек |
| line-strong | rgba(255,255,255,.12) | `border-line-strong` | Границы вторичных кнопок, пилюль |
| input | #66707E | `border-input` | Границы интерактивных полей (≥3:1, WCAG 1.4.11) |
| foreground | #F2F4F7 | `text-foreground` | Основной текст |
| muted | #9AA3AF | `text-muted-foreground` | Вторичный текст |
| dim | #66707E | `text-dim` | Только декор/неинформативные подписи (4.0:1 — **не** для значимого текста) |
Старые имена `graphite-*` оставлены как алиасы на новые значения (совместимость).

### 2.2 Акцент (один) и gold
- **lime #C8F53B** = `--primary`/`--ring`; текст на лайме **#090B0E**. Hover — `lime-400` #D6F76A. Используется для: главного CTA, выбранного исхода, WINNER, активной вкладки/пункта навигации, фокуса. Не более одного lime-CTA на экран. Никаких фиолетовых/синих градиентов, никаких градиентов там, где работает плоский цвет (единственный градиент — фон hero-ассета).
- **gold #E6B965** (`text-gold`, `Badge variant="gold"`) — **только** призы и бонусы (Prize pool, суммы выплат). Не для декора и статусов.

### 2.3 Семантика
success #34D399 (ALIVE, PAID, LIVE), danger #FF4D5E (ELIMINATED, ошибки), warning #FBBF24 (дедлайн <1 ч, PENDING), info #60A5FA (offline-баннер, нейтральные подсказки). Статус никогда не передаётся одним цветом: иконка/точка + текст. **LIVE — статичный бейдж** (зелёная точка без анимации), только для идущего турнира.

### 2.4 Контраст WCAG AA (формула WCAG 2.1, проверено скриптом)
| Пара | Контраст | Норма |
|---|---|---|
| foreground #F2F4F7 на bg / surface-1 | 18.2 / ≈16.8 | AAA |
| muted #9AA3AF на bg / surface-3 | 7.9 / 6.4 | AA+ |
| lime #C8F53B на bg / surface-3 | 15.8 / 12.9 | AAA |
| #090B0E на lime (кнопка) | 15.6 | AAA |
| gold #E6B965 на surface-1 | 10.2 | AAA |
| success #34D399 на surface-1 | 9.7 | AAA |
| danger #FF4D5E на surface-1 / surface-3 | 5.7 / 5.0 | AA |
| warning #FBBF24 на surface-1 | 11.1 | AAA |
| info #60A5FA на surface-1 | 7.3 | AAA |
| dim #66707E на bg / surface-1 | 4.0 / 3.7 | только non-text (≥3:1) |
Фокус: кольцо 2 px `--ring` + offset 2 px `--background`. Интерактивные границы — `--input`, не `--line`.

## 3. Типографика
- **Inter** через `next/font/google` (`display: swap`, subset `latin`, `--font-sans`). Один шрифт; JetBrains Mono удалён (аудит: smell #1). Системный моно (`font-mono` → `ui-monospace`) — только для ID, IP, адресов кошельков, кода и аудит-лога в админке.
- **Числа** (таймеры, призы, счётчики, места, счёт) — `tabular-nums` на Inter.
- Шкала: xs 12/16, sm 14/20, base 16/24, lg 18/28, xl 20/28, 2xl 24/32, 3xl 30/36, 4xl 36/40. Минимум для текста на мобиле — 14 px; поля ввода — 16 px.
- Заголовки: H1 `3xl/800`, H2 `2xl/700`, H3 `lg/600`. Подписи — `sm`, `text-muted-foreground`. **Нет uppercase+tracking «бровей»** над заголовками.

## 4. Отступы, радиусы, тени, слои
- Сетка 4 px; шкала Tailwind (1=4px … 24=96px). Отступ контейнера: 16 px (mobile), 24 px (md+). Вертикальный ритм карточек — `gap-3` (12), секций — `gap-6` (24).
- Радиусы: `sm` 8, `md` 10, `lg` 12 (карточки, поля, кнопки), `xl` 16 (модалки, bottom sheet), `full` (бейджи, аватары).
- Тени (на графите заметны слабо, элевацию дополнительно задаёт светлота поверхности): `sm` — карточки, `md` — dropdown, `lg` — модалки/sheet, `glow` — выбранный исход и WINNER.
- Touch target ≥ 44×44 px, расстояние между целями ≥ 8 px.
- z-index: контент 0, sticky-хедер/таб-бар 40, dropdown 50, модалка/sheet 60, toast 70.

## 5. Брейкпоинты (mobile-first)
`base` 0–479 (проектируем здесь), `sm` 480, `md` 768 (планшет: 2 колонки, админка получает боковое меню), `lg` 1024 (десктоп: таблицы, 3 колонки турниров), `xl` 1280. Контейнер игрока max 640 px по центру на ≥md (игра — «колонка»); админка — до 1200 px.
Навигация игрока: шапка — вордмарк, справа «Sign in» (гость) или аватар-инициал → Profile; ≥md в шапке меню Tournaments / Leaderboard / Rules, <md — нижний таб-бар. Пункт Challenges не показываем (механики нет, Phase 2). Футер (`SiteFooter`): вордмарк, «18+ Free to play. No purchases. Prizes are provided by LastPick.», ссылки Rules; Support/Telegram — только если заданы `NEXT_PUBLIC_SUPPORT_URL` / `NEXT_PUBLIC_TELEGRAM_URL`. Админка: <md — drawer (burger), ≥md — боковая панель 240 px.

## 6. Компоненты shadcn/ui
Базовые (устанавливаются `shadcn add`): `button, card, badge, input, label, form, select, tabs, table, dialog, alert-dialog, sheet, dropdown-menu, toast (sonner), skeleton, alert, switch, tooltip, avatar, progress, separator, pagination`.
Кастомные композиции LastPick (поверх shadcn; только презентация, данные — по `API_CONTRACT.md`):
| Компонент | Основа | Варианты / состояния |
|---|---|---|
| `Wordmark` | svg | `sm`, `md` |
| `Pill` | span | нейтральная инфо-пилюля, статичная, без точки (`components/ui/pill.tsx`) |
| `Button` | cva | `default` (lime), `secondary` (поверхность + line-strong, без glass), `outline`, `ghost`, `destructive`, `link` |
| `Badge` | cva | `success/danger/warning/info/gold/winner`; `LiveBadge` — статичный LIVE |
| `PlayerShell` / `SiteFooter` | layout | шапка (Sign in / аватар) и футер, см. §5 |
| `StatusBadge` | Badge | `ALIVE` (success), `ELIMINATED` (danger), `WINNER` (lime+glow), `PENDING` (warning), `PAID` (success), `LIVE` (info), `CANCELLED` (muted), `BANNED` (danger) — всегда иконка + текст |
| `LockTimer` | tabular-nums | `>1h` (muted), `<1h` (warning), `<5m` (danger, без пульса), `locked` («Picks closed»). Обновляется раз в секунду; время «сейчас» берётся с сервера (смещение), не из локальных часов |
| `TournamentCard` | Card | `OPEN`, `RUNNING`, `FINISHED`; joined / not joined; sport-иконка ⚽ / 🏀 (SVG, не emoji в проде) |
| `AliveCounter` | текст + Progress | «128 of 512 still in» |
| `MatchPickCard` | Card + ToggleGroup | состояния ниже |
| `PickToggle` | ToggleGroup (radio) | кнопки 1 / X / 2 ≥ 56 px высотой; X не рендерится при `sport=BASKETBALL` (2 колонки вместо 3); `selected` = lime border + glow; `disabled` |
| `ScoreInput` | Input mono | формат `H-A`, `inputmode="numeric"`, inline-ошибка Zod, подпись «Optional — tiebreaker only» |
| `TeamLogo` | Avatar | fallback — инициалы на `graphite-800` |
| `RoundResultPanel` | Card/Alert | `survived`, `eliminated`, `cancelled-match`, `round-postponed` |
| `LeaderboardRow` | table row / card | текущий игрок закреплён и подсвечен |
| `WalletField` | Input mono + Button | валидация, «Saved», маска при показе |
| `PayoutStatus` | Card | `none`, `PENDING`, `PAID` (+ `paidAt`) |
| `OfflineBanner` | Alert info | sticky под хедером |
| `ErrorState`, `EmptyState` | Card | иллюстрация-иконка, заголовок, пояснение, действие |
| `AdminKpiCard`, `DataTable` (+ sort/filter/pagination), `ConfirmDialog`, `LogoUpload`, `FlagChip` | см. `screens/admin.md` | |

### 6.1 Карта состояний MatchPickCard
`idle` (ничего не выбрано) → `selected` (локально, не сохранено) → `saving` (кнопка Spinner, ToggleGroup disabled) → `accepted` («Pick saved», success-галка; можно менять до lockAt, если SPEC §9 п.5 = «да» — ⏳ Owner; пока UI допускает изменение) → `error` (inline + retry) → `locked` («Picks closed», выбор показан серым, readonly) → `result` (✔ угадал / ✘ не угадал / — отменён).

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

## 12. Аудит по UI-чеклисту (GGG-82.1)
Источник: gist «LLM UI Smells & How to Avoid Them» (birep). Проверены: утверждённый прототип (по брифу GGG-82; файл прототипа/скриншоты недоступны в окружении дизайнера — аудит построен на текстовом брифе), текущий `apps/web`.

| Пункт gist | Прототип | Текущий `apps/web` | Решение |
|---|---|---|---|
| Motivation (анимации/градиенты/рамки) | Подсветка кубков в hero, glass-кнопки, пульс LIVE | `pulse-lock` на таймере <5 мин, `shadow-sm` на каждой карточке, glow у выбранного исхода | Hero: один статичный фон `hero-bg.webp` (6 КБ) как «атмосфера» — единственный градиент. Glass-кнопки → плоская `secondary` (поверхность + `line-strong`). Пульс таймера убран (цвет danger уже сообщает срочность). Тень с карточек снята, структура — линией. Glow оставлен только у выбранного исхода/WINNER (состояние). Blur — только оверлей модалки входа (фокус на форме) |
| Eyebrows (mono/uppercase-подписи) | «PRIZE POOL», «NEXT MATCH IN», «HOW IT WORKS», группы «PREDICTIONS/PROFILE» mono uppercase | JetBrains Mono на числах, KPI, таймере | Это брови → обычный Inter, sentence case, `text-sm text-muted-foreground`: «Prize pool», «Next match in», «How it works». JetBrains Mono удалён из бандла; числа — `tabular-nums`. Системный моно — только ID/IP/адреса в админке (это «серийники/терминальный вывод») |
| Telemetry (пульс/бейджи на статике) | Пульс у LIVE; точка в пилюле «Season 1»; чипы «New», «Repeatable», «Resets daily» | LIVE как `info`-бейдж | `LiveBadge` статичный, показывается только у реально идущего турнира. Точка у «Season 1» убрана (`Pill` без индикатора). «New», «Repeatable», «Resets daily» — не делаем (Phase 2 / нет состояния) |
| Leakage (тексты о стеке) | Нет | «No password needed.» на входе — описание реализации, не задачи | Убрано; в тексте входа: «Welcome back / Sign in to LastPick». Коды ошибок и имена полей БД в UI не показываются (`errors.*`) |
| Copy voice | «Real prizes», «Pick. Survive. Win.» | «Email me a sign-in link» ок | «Real prizes» оставлено (описывает факт: призы от LastPick). Кнопки — глаголы: «Send magic link», «Go to tournaments». Слов elevate/unlock/seamless нет. Подсказка, повторяющая кнопку, не используется |
| Containers (карточки в карточках, сетки) | Сетка 4 карточек-метрик (Level/Accuracy/Points/Tournaments), мини-карточки «Next quest/Quests left», стопка карточек в «How it works» | `KpiCard`-сетка только в админке (сводка — оправдана), `Card` вокруг каждой строки списков | Профиль: Phase 2-метрики не делаем; Overview MVP — разделы со строками и разделителями. «How it works» — нумерованный список + **одна** карточка-превью. Карточки турниров: без вложенных мини-карточек, Prize/Next match — колонки текста |
| Iconography | Эмодзи не найдены; Lucide | Эмодзи ⚽/🏀 только в старом макете `player.md` | Только Lucide (одна толщина); иконка — когда добавляет смысл (нав., статусы). Эмодзи в UI запрещены, спорт — SVG |
| Smell 4 (purple/aurora) | Один lime + gold | lime, графит | Один акцент lime; gold строго для призов; градиентов нет, кроме hero-ассета |
| Smell 7 (disabled-кнопка с инструкцией, слоганы) | Кнопки входа заблокированы до галочки (предположительно) | — | Решение CTO: кнопки активны, при клике без галочки — инлайн-ошибка у чекбокса (`signin.md`) |
| Smell 8 («tasteful AI») | Тёмная палитра по домену игры, без serif/терракоты | — | Не затронуто: стиль задан брендом |
| Дубли («Free to play», «18+», «New», «Results update right after the final whistle.») | Повторяются на главной/профиле | Футер + Rules + вход | «Free to play» — один раз в пилюле hero + юр. строка в футере; «18+» — футер и модалка входа (юридическое согласие), не в hero; «New» и «Results update…» убраны |

### Заметные отклонения от прототипа
| Пункт | Что изменено | Почему |
|---|---|---|
| Eyebrows | Mono uppercase-подписи → Inter sentence case | Чеклист: моно только для терминального вывода |
| Telemetry | LIVE без пульса, пилюля Season без точки | Пульс на статике = фейковая телеметрия |
| Motivation | Glass-кнопки → плоская secondary | Нет коммуникации состояния |
| Containers | «Стопка карточек» превью → одна карточка; метрики-сетка не делается | «Card inception» |
| Объём (CTO) | Challenges в шапке, тост, колокольчик, LP/LVL, Level & EXP, welcome-модалка, Achievements — не реализуются | MVP, AGENTS.md §9; перенос в GGG-58/GGG-59 |
| Smell 7 | Чекбокс 18+ без disabled-кнопок | Решение CTO |
