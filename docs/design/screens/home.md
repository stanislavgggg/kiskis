# Главная `/` (GGG-82.2) — спека

Статус: реализуется Frontend Coder в GGG-85 по этому файлу. Источник стиля — утверждённый прототип (`?view=home|homeauth`) с корректировками аудита (`docs/DESIGN.md` §12). Бизнес-логику/API не менять; данные — только существующие эндпоинты.
Токены/компоненты: `Button` (default = lime, `secondary`), `Pill`, `Badge`/`LiveBadge`, `Card`, `Countdown`. Числа/призы/таймеры — `tabular-nums`. Gold (`text-gold`) — **только** Prize pool.

## Композиция (mobile 360–430 → desktop)
```
┌ Header: Wordmark · Tournaments Leaderboard Rules · [Sign in] ┐  (sticky, `PlayerShell`)
│ HERO (фон /hero-bg.webp, bg-cover, затемнение к низу)        │
│   (Season 1 · Free to play · Real prizes)   ← Pill, без точки│
│   Pick. Survive. Win.                       ← H1 5xl/800, «Win.» text-primary
│   One wrong pick and you're out. Guess right and move on.    │
│   **How many rounds can you survive?**      ← muted + foreground/600
│   [How it works]  [Go to tournaments →]     ← secondary + default(lime) — единственный lime-CTA в hero
│ ТУРНИРЫ (до 2 реальных, из существующего API)                │
│   Weekend Cup                       [LIVE]                   │
│   Football · 512 players                                     │
│   Prize pool        Next match in                            │
│   1 000 USDT (gold) 02:14:09                                 │
│ HOW IT WORKS  id="how-it-works"                              │
│   It all starts with one pick                                │
│   1 Choose  2 Confirm  3 Watch the result  (+превью пика)    │
└ Footer (`SiteFooter`) ───────────────────────────────────────┘
```
- Карточки турниров: **без вложенных карточек**; Prize/Next match — две колонки текста, разделитель `border-t`, не мини-карточки. На mobile карточки в одну колонку, desktop — 2 колонки (только если их 2).
- «How it works»: 3 шага — нумерованный список (цифра крупно `tabular-nums`, заголовок + 1 строка). Превью «Confirmed pick» справа (≥md) — **одна** карточка, не стопка; на mobile под шагами или скрыта. Нет моно-«бровей», заголовки секций — обычный Inter (`text-sm font-semibold text-muted-foreground` допустим как подпись, **не uppercase/tracking**).
- Фон hero: `apps/web/public/hero-bg.webp` (6 КБ, CSS `background-image` + `bg-cover bg-top`), без `<img>` с чужими изображениями; LCP — текст.
- Тост челленджа — **не реализуется** (Phase 2, GGG-58).
- Залогиненный игрок: шапка с аватаром (уже в `PlayerShell`); hero CTA остаётся. Счётчики/LP/LVL/колокольчик — **Phase 2, не реализуется**.

## Тексты (ключи `landing.*` в `messages/en.json`)
`pill` «Season 1 · Free to play · Real prizes» · `titleA` «Pick.» `titleB` «Survive.» `titleC` «Win.» · `subtitle` «One wrong pick and you're out. Guess right and move on.» · `subtitleEm` «How many rounds can you survive?» · `ctaHow` «How it works» · `ctaTournaments` «Go to tournaments» · `prizePool` «Prize pool» · `nextMatch` «Next match in» · `players` «{count} players» · `howTitle` «It all starts with one pick» · шаги: `step1Title` «Choose» / `step1Body` «Pick the team you think wins the match.» · `step2Title` «Confirm» / «Lock it in before the deadline. No take-backs.» · `step3Title` «Watch the result» / «Right pick — you advance. Wrong pick — you're out.» · превью: `previewTitle` «Confirmed pick», `previewRound` «Round {n}», `previewStarts` «Match starts in», `previewPick` «Your pick to win», `previewLocked` «Locked in».
Дубль «Free to play»: на главной он **один раз** — в Pill; футер содержит юр. строку (остаётся). Не добавлять «New», «Results update right after the final whistle.».
LIVE-бейдж — только если турнир реально `RUNNING`; статичный.

## Состояния
| Состояние | Поведение |
|---|---|
| loading | skeleton двух карточек турниров (по форме), hero рендерится сразу |
| empty (нет активных турниров) | вместо карточек одна строка «No tournaments are running right now.» + ссылка «See all tournaments»; hero/CTA остаются |
| error API | inline `ErrorState` под CTA с «Try again»; hero не ломается |
| deadline passed (на карточке) | `Countdown` показывает «Picks closed» (`data-state="locked"`), кнопки не disabled — ведут в турнир |
| offline | глобальный `OfflineBanner`; таймеры идут по серверному смещению |
| mobile | CTA в столбик на ≤479 (`flex-col`, full width), первая кнопка — lime; H1 `text-4xl`; без горизонтального скролла |

## Что сохранить (data-testid)
`tournament-card`, `tournament-name`, `tournament-prize`, `tournament-status`, `tournament-alive` (на карточках турниров, если переиспользуется список), `header-signin`, `header-avatar`, `site-footer`, `live-badge`. Редирект `/` → `/tournaments` из MVP заменяется главной: E2E, ожидающие редирект, обновляет QA (отметить в PR GGG-85).
