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

## 2. Цвет
Тёмная тема — по умолчанию (`:root`), светлая — опциональный класс `.light` (в MVP переключателя нет; токены готовы).

### 2.1 Графит (нейтрали)
| Токен | HEX | Назначение |
|---|---|---|
| graphite-950 | #0A0C0F | Фон под модалками/оверлей |
| graphite-900 | #0E1013 | `--background` |
| graphite-850 | #16191E | `--card`, `--popover` |
| graphite-800 | #1D2127 | `--secondary`, `--muted`, hover-карточки |
| graphite-700 | #2A3039 | `--border` |
| graphite-600 | #3A414B | Разделители, скелетоны |
| graphite-500 | #66707E | `--input` (граница полей, ≥3:1) |
| graphite-400 | #9AA3AF | `--muted-foreground` |
| graphite-300/200/100 | #C3C9D1 / #DDE1E6 / #F2F4F7 | Текст; 100 = `--foreground` |

### 2.2 Лайм (акцент)
`lime-500 #B6F23A` = `--primary` и `--ring`; 400 (hover), 300/200 (подсветки), 600/700 — для светлой темы и текста лаймом на светлом фоне. Текст поверх лайма — только `graphite-900`.
Лайм используется для: главного CTA, выбранного исхода, WINNER, активной вкладки, фокуса. Не более одного лаймового CTA на экран.

### 2.3 Семантика
| Роль | HEX | Использование |
|---|---|---|
| success | #34D399 | ALIVE, «принято», PAID |
| warning | #FBBF24 | Дедлайн близко (<1 ч), PENDING, флаг мультиакка |
| danger | #F87171 | ELIMINATED, ошибки, бан, отмена |
| info | #60A5FA | Нейтральные подсказки, offline-баннер, LIVE |

Статус никогда не передаётся одним цветом: всегда иконка + текст (a11y).

### 2.4 Контраст WCAG AA (рассчитан по формуле WCAG 2.1)
| Пара | На `#0E1013` | На карточке `#16191E` | Норма |
|---|---|---|---|
| foreground #F2F4F7 | 17.3:1 | 16.0:1 | AAA |
| muted #9AA3AF | 7.5:1 | 6.9:1 | AA/AAA |
| lime #B6F23A (текст/иконки) | 14.3:1 | 13.2:1 | AAA |
| success #34D399 | 9.9:1 | 9.2:1 | AAA |
| warning #FBBF24 | 11.4:1 | 10.6:1 | AAA |
| danger #F87171 | 6.9:1 | 6.4:1 | AA |
| info #60A5FA | 7.5:1 | 6.9:1 | AA |
| `graphite-900` на lime-500 (кнопка) | 14.3:1 | — | AAA |
| `--input` #66707E граница (non-text) | ≈3.8:1 | — | ≥3:1 |
Декоративная `--border` (#2A3039, ~1.5:1) не несёт смысла; интерактивные границы используют `--input`. Фокус: кольцо 2 px `--ring` + offset 2 px `--background`.

## 3. Типографика
- **Inter** (UI, display 700/800) и **JetBrains Mono** (счёт `2-0`, таймеры, адреса кошельков, коды) через `next/font/google`, `display: swap`, subset `latin`, переменные `--font-sans`, `--font-mono`. Фолбэк — `system-ui`.
- Шкала: xs 12/16, sm 14/20, base 16/24, lg 18/28, xl 20/28, 2xl 24/32, 3xl 30/36, 4xl 36/40. Минимум для текста на мобиле — 14 px; поля ввода — 16 px (чтобы iOS не зумил).
- Числа (таймер, счёт, KPI, позиция) — `font-mono` / `tabular-nums`.
- Заголовки: H1 `3xl/800`, H2 `2xl/700`, H3 `lg/600`. Подписи — `sm`, `text-muted-foreground`.

## 4. Отступы, радиусы, тени, слои
- Сетка 4 px; шкала Tailwind (1=4px … 24=96px). Отступ контейнера: 16 px (mobile), 24 px (md+). Вертикальный ритм карточек — `gap-3` (12), секций — `gap-6` (24).
- Радиусы: `sm` 8, `md` 10, `lg` 12 (карточки, поля, кнопки), `xl` 16 (модалки, bottom sheet), `full` (бейджи, аватары).
- Тени (на графите заметны слабо, элевацию дополнительно задаёт светлота поверхности): `sm` — карточки, `md` — dropdown, `lg` — модалки/sheet, `glow` — выбранный исход и WINNER.
- Touch target ≥ 44×44 px, расстояние между целями ≥ 8 px.
- z-index: контент 0, sticky-хедер/таб-бар 40, dropdown 50, модалка/sheet 60, toast 70.

## 5. Брейкпоинты (mobile-first)
`base` 0–479 (проектируем здесь), `sm` 480, `md` 768 (планшет: 2 колонки, админка получает боковое меню), `lg` 1024 (десктоп: таблицы, 3 колонки турниров), `xl` 1280. Контейнер игрока max 640 px по центру на ≥md (игра — «колонка»); админка — до 1200 px.
Навигация игрока: нижний таб-бар (Tournaments, Leaderboard, Rules) + аватар/Profile в верхнем хедере; ≥md — горизонтальное верхнее меню. Админка: <md — drawer (burger), ≥md — боковая панель 240 px.

## 6. Компоненты shadcn/ui
Базовые (устанавливаются `shadcn add`): `button, card, badge, input, label, form, select, tabs, table, dialog, alert-dialog, sheet, dropdown-menu, toast (sonner), skeleton, alert, switch, tooltip, avatar, progress, separator, pagination`.
Кастомные композиции LastPick (поверх shadcn; только презентация, данные — по `API_CONTRACT.md`):
| Компонент | Основа | Варианты / состояния |
|---|---|---|
| `Wordmark` | svg | `sm`, `md` |
| `StatusBadge` | Badge | `ALIVE` (success), `ELIMINATED` (danger), `WINNER` (lime+glow), `PENDING` (warning), `PAID` (success), `LIVE` (info), `CANCELLED` (muted), `BANNED` (danger) — всегда иконка + текст |
| `LockTimer` | mono-текст | `>1h` (muted), `<1h` (warning), `<5m` (danger + `pulse-lock`), `locked` («Picks closed»). Обновляется раз в секунду; время «сейчас» берётся с сервера (смещение), не из локальных часов |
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
WCAG 2.1 AA; ToggleGroup — `role=radiogroup` со стрелками; таймер — `role=timer`, `aria-live=off` (объявляем только пороги 1 ч / 5 мин / «closed» `aria-live=polite`); статусы — иконка + текст; `prefers-reduced-motion` отключает `pulse-lock`/shimmer; фокус всегда виден; формы — `label` + `aria-describedby` для ошибок; модалки — focus trap (Radix).

## 11. Открытые вопросы (⏳ Owner, влияют только на тексты/состояния, дизайн не блокируют)
- SPEC §9 п.10 — публичное имя в лидерборде и область (турнир/глобально): в макетах `displayName` с fallback на маскированный email, лидерборд по турниру.
- §9 п.1/2 — правило победителя и сумма выплаты: экран WINNER и PayoutStatus показывают `amount` как «Prize», без формулы.
- §9 п.3/4/5 — перенос раунда, override в SETTLED, смена прогноза: макеты содержат состояния `postponed` и «Update pick», детали текста уточнить после решения.
- Домен/OG-картинка/favicon — после решения Owner.
