# Главная `/` v2 (GGG-147, эпик GGG-146) — насыщенная главная

Статус: спека для Frontend Coder (после Architect: публичные эндпоинты). Референс — Olympiq (`/`, `/schedule`, `/results`, `/table`): ритм сетки, плотность, крупные числа, бегущая строка. Тексты и изображения Olympiq **не копируем**. Бизнес-логику/API не менять. Токены и примитивы: `docs/DESIGN.md` §2–§6, `components/ui/grid.tsx`, `Button`, `Badge`, `Countdown`. Все строки — ключи `landing.*` (`messages/en.json`). Фото — `docs/design/ASSETS.md` (запрет на фото из v1 **отменён**).

Принципы: всё на линиях `#3B3B3B`, рамка 1200 px, фон `#0E0E0E`, лайм `#C6F24E`-семейство из токенов только для CTA, счёта, цифр. Реальные данные вместо декоративных; пустые данные — честные empty-состояния, не выдуманные цифры.

## Композиция сверху вниз
```
0  Шапка 64px (как есть)
1  TICKER  — бегущая строка LIVE / NEXT                       (full-bleed, 40px)
2  HERO    — H1 + реальные факты (2 колонки md+)
3  NEXT DEADLINE — ближайший lockAt: фото | отсчёт | фото
4  LIVE TOURNAMENTS — строки (есть, до 4)
5  LATEST RESULTS — сетка 3×2 карточек результатов
6  HOW IT WORKS — 3 шага с графикой
7  TOP 3 — мини-лидерборд лидирующего турнира
8  TRUST — призы / честная игра / FAQ-тизер
9  FINAL CTA
10 Футер
```

### 1. Ticker (бегущая строка)
- Полоса 40 px, border-y `#3B3B3B`, `label-data` 12/16 uppercase, моноширинные цифры. Элементы разделены `●` (лайм у LIVE и NEXT, muted у остальных).
- Элемент: `● LIVE  Team A 1–0 Team B / 63'` или `● NEXT  Team A vs Team B / Madrid · 14 Dec, 20:00`. Источник — матчи, привязанные к активным турнирам: сначала LIVE, затем ближайшие NEXT (до 8 элементов).
- Анимация CSS `translateX` 40 с linear infinite, дубль контента для бесшовности; пауза по hover/focus; при `prefers-reduced-motion` — статичная строка с горизонтальным скроллом, без анимации. Контейнер `role="marquee"` + `aria-live="off"`; каждый элемент — ссылка на матч/турнир.
- Состояния: loading — один skeleton-сегмент; empty — полоса **скрыта** (не пустая); error — скрыта, без ErrorState (некритично).
- LIVE-метка только у матча в статусе live; счёт обновляется через существующий polling/SWR, анимации счёта нет.

### 2. Hero — с реальными фактами
- Ячейка A: H1 «Pick. Survive. Win.» (clamp 44→90), body 20/30 muted, лайм-CTA «Go to tournaments» + secondary «How it works».
- Ячейка B: 3 числа-факта 2×: `players` (всего игроков, в живых турнирах), `prizePool` (суммарный призовой пул, USDT), `matchesToday` (матчей сегодня). `tabular-nums`, крупные 72/72 лаймовые числа, подпись `label-data`. Если значение 0/нет данных — подставляется иная метрика (`tournamentsLive`), никаких «0 players».
- Фон hero: монохромное фото `football-match.webp` в ячейке B за числами с затемнением `#0E0E0E` 70 % (контраст чисел ≥ 7:1). `priority`, `sizes="(min-width:768px) 50vw, 100vw"`. На mobile фото уходит под ячейку A как тонкая полоса 160 px либо скрывается ≤479.
- Состояния: loading — числа skeleton по форме (hero-текст рендерится сразу); error — числа скрыты, ячейка B остаётся с фото; empty — см. выше.

### 3. Next deadline
```
┌ фото-слева ─┬──────────────────────────────────┬─ фото-справа ┐
│ basketball  │ label: «Tournament · Round 3»     │ football      │
│ (md+ only)  │ Команда A  vs  Команда B           │ (md+ only)    │
│             │ город · дата                       │               │
│             │ 02 : 14 : 33 : 08   (DAYS:HRS:MIN:SEC, 96/96 лайм)│
│             │ [ Make your pick ]  (лайм)        │               │
└─────────────┴──────────────────────────────────┴───────────────┘
```
- Показывает матч с ближайшим будущим `lockAt` среди активных турниров, где приём прогнозов открыт. Заголовок-label: «турнир · раунд». Команды — логотипы 48 px + названия H3; нет лого → инициалы в круге `#2A2A2A`.
- Отсчёт: `Countdown` крупный вариант, 4 сегмента с подписями DAYS/HOURS/MINUTES/SECONDS (`label-data` под числом), разделитель `:`; `tabular-nums`, `aria-live="off"` + `aria-label` с полным текстом, таймер на серверном смещении. Сегменты 00 не прячем.
- Фото по бокам: `basketball-hoop-b.webp` слева, `football-stadium-a.webp` справа, `object-cover`, `aria-hidden`, `alt=""`, затемнение ≥60 %; на mobile (<768) скрыты, блок — одна колонка, отсчёт сегментами 2×2 или в строку 56 px.
- CTA «Make your pick» → `/tournaments/[id]` (страница выбора).
- Состояния: loading — skeleton блока (отсчёт 4 серых сегмента); empty (нет открытых дедлайнов) — «No open picks right now» + «See all tournaments», без фото-боковин; error — `ErrorState` + «Try again»; deadline passed — не показываем этот матч, берём следующий; если в момент просмотра `lockAt` наступил → `Picks closed` (`data-state="locked"`, muted) и CTA «See picks»; eliminated (вошедший игрок выбыл в этом турнире) — вместо CTA «You're out · See leaderboard», danger-текст + иконка; игрок уже сделал прогноз — «Your pick: Team A · Change» (до lockAt).

### 4. Live tournaments (сохраняется из v1)
Без изменений по структуре: до 4 `GridRow` (дата/спорт · название · игроки · призовой пул USDT · countdown · Join), hover olive `#212514`, ссылка «See all tournaments». Состояния loading/empty/error/deadline passed/eliminated/offline — как в v1 (таблица в конце). `data-testid` сохранить.

### 5. Latest results (3 × 2)
- Сетка 3 колонки md+, 2 колонки sm, 1 колонка mobile; 6 карточек, каждая ячейка на линиях, без скругления.
- Ячейка: `label-data` «Madrid · 12 Dec» → два лого 40 px по краям → крупный **лаймовый счёт** `2 – 1` (display 56/56, `tabular-nums`) → строка победителя `{team} WINS` (`label-data`, белый; ничья — «DRAW»; баскетбол — без ничьей) → нижняя строка «**N players out**» (иконка, `text-danger` только число, остальное muted) и маленький `Badge` спорта.
- Клик по карточке → страница матча/турнира. hover olive. Фото не используем (чистая типографика); опционально `football-stadium-b.webp` как фон заголовка секции.
- Ссылка под сеткой «All results».
- Состояния: loading — 6 skeleton-ячеек по форме; empty (нет завершённых матчей) — одна ячейка «No results yet — the first matches are coming up.»; error — `ErrorState` «Try again» в рамке секции; частично меньше 6 — остальные ячейки пустые с линиями (сетка не «рвётся»). Данные «players out» могут отсутствовать → строку скрыть.

### 6. How it works (с графикой)
- 3 колонки, ячейка: крупная лаймовая цифра 120 px + **иллюстрация-пиктограмма** 96 px (inline SVG, линейная, stroke 2 px, белая/лайм): 1 — карточка матча с тремя кнопками 1/X/2 («Choose»); 2 — замок/галочка («Confirm before the deadline»); 3 — человечки, один гаснет («Survive or you're out»). Заголовок + 1 строка текста.
- Графика — только inline SVG из `components/illustrations/*`, `aria-hidden`; без растровых картинок. Mobile — вертикальный стек, цифра слева.
- Тексты — ключи `landing.step1..3` (+ `landing.step*Alt` для подписей).

### 7. Top 3
- Заголовок «Top players» + имя турнира-лидера (по числу живых; фиксируется Architect). Три ряда `GridRow`: место 1/2/3 (display 72 лайм у №1), ник (маска/инициалы по privacy SPEC), `skillScore`, статус «Alive» / «Out». Справа ссылка «Full leaderboard».
- Состояния: loading — 3 skeleton-ряда; empty — «Nobody's picked yet — be the first.» + CTA; error — `ErrorState`.

### 8. Prizes / Trust / FAQ-тизер
- 3 ячейки на линиях: **Prizes** (суммарный призовой пул крупным числом + «paid by the company, outside the app»), **Fair play** (3 пункта: free to play, no purchase needed, deadline = server time), **FAQ-тизер** (3 вопроса-аккордеона, закрыты по умолчанию; ссылка «All rules» → `/rules`). Без обещаний реальных денег/тотализатора; тексты согласовать с SPEC (free-to-play/sweepstakes).
- Состояния: статичный контент; призовой пул — skeleton/скрыт при ошибке данных (остальное остаётся).

### 9. Final CTA
- Полноширинная ячейка: H2 «Ready to make your first pick?», лайм-CTA «Go to tournaments» (для гостя — «Sign in», ведёт на signin; для залогиненного — «Make your pick», если есть открытый дедлайн). Один лайм-CTA на экран-секцию.

## Mobile (≥360 px)
Один столбец; нет горизонтального скролла (кроме ticker); H1 clamp 44; hero-числа 3 в столбик или 3 в ряд с 48 px; Next deadline — без боковых фото, отсчёт 56 px; results — 1 колонка (2 на ≥480); тап-цели ≥44 px; секции отделены линиями. Sticky-CTA не вводим.

## Глобальные состояния
| Состояние | Поведение |
|---|---|
| loading | каждая секция независимо показывает skeleton по форме; hero-текст и шапка сразу |
| empty | у секции своя пустая ячейка с текстом и ссылкой; пустой ticker скрыт |
| error API | `ErrorState` + «Try again» только в упавшей секции, остальные живут |
| deadline passed | `Countdown` = «Picks closed» (`data-state="locked"`, muted), CTA «See picks» (не disabled) |
| eliminated | «Out» (danger + иконка) вместо Join/Make your pick, CTA «See leaderboard» |
| offline | `OfflineBanner`; таймеры по серверному смещению |
| reduced motion | ticker статичен; без анимаций счёта |

## Данные по секциям (вход для Architect — публичные эндпоинты, без auth)
| Секция | Нужные данные |
|---|---|
| Ticker | список ≤8 матчей активных турниров: `matchId`, `tournamentId`, `sport`, `status` (live/scheduled), `homeTeam{name,logoUrl?}`, `awayTeam{…}`, `score{home,away}` (live), `minute?`, `city?`, `startsAt` |
| Hero facts | `playersAlive` (суммарно по RUNNING), `prizePoolTotal` (USDT), `matchesToday`, `tournamentsLive` |
| Next deadline | ближайший открытый `lockAt`: `tournamentId`, `tournamentName`, `roundNumber`, матч (`homeTeam`, `awayTeam`, `city`, `startsAt`), `lockAt`, `serverNow` (для смещения); для залогиненного — `myPick?` и `isEliminated` (может быть отдельным запросом с auth) |
| Live tournaments | как сейчас: `id`, `name`, `sport`, `startsAt`, `status`, `playersAlive`, `prizePool`, `lockAt`/следующий дедлайн, `joined?`, `eliminated?` |
| Latest results | 6 последних завершённых матчей: `matchId`, `tournamentId`, `sport`, `city`, `finishedAt`/`startsAt`, команды (+лого), `score`, `winner` (home/away/draw), `playersEliminated` (кол-во выбывших на матче; nullable) |
| How it works | статика (i18n) |
| Top 3 | `tournamentId`, `tournamentName`, топ-3 `{rank, displayName (маскированный), skillScore, status alive/out}` |
| Prizes/Trust/FAQ | `prizePoolTotal` (из hero facts), остальное статика (i18n) |
| Final CTA | сессия (гость/игрок) + флаг наличия открытого дедлайна (из блока Next deadline) |

Требования к данным: публичные эндпоинты кэшируются (ISR/SWR ≤30 с), лого команд опциональны, нужен `serverNow` для всех отсчётов, не отдавать email/PII (ники маскировать).

## i18n-ключи (новые, `landing.*`)
`ticker.live`, `ticker.next`, `hero.facts.{players,prize,matchesToday}`, `deadline.{title,round,makePick,changePick,closed,seePicks,out,empty}`, `countdown.{days,hours,minutes,seconds}`, `results.{title,wins,draw,playersOut,empty,all}`, `how.{step1,step2,step3}` (+Alt), `top.{title,empty,full}`, `trust.{prizes,fair,faq}`, `cta.final`. Новые ключи — только `messages/en.json`.

## Удалено / сохранено
Остаётся удалённым из v1: пилюля «Season 1…», gold на пуле, glow, превью-карточка «Confirmed pick», скруглённые карточки, тост челленджа, счётчики LP/LVL. `hero-bg.webp` прежнего стиля не возвращается; используются только файлы из `ASSETS.md`.

## Что сохранить (data-testid)
`tournament-card`, `tournament-name`, `tournament-prize`, `tournament-status`, `tournament-alive`, `header-signin`, `header-avatar`, `site-footer`, `live-badge`. Новые: `home-ticker`, `home-next-deadline`, `home-countdown`, `home-results`, `home-result-card`, `home-top3`, `home-final-cta`.
