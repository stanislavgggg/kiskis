# Главная `/` (GGG-92) — спека под Olympiq

Статус: реализуется Frontend Coder (GGG-85) по этому файлу. Референс — Olympiq (`/`): палитра, ритм сетки, строки, кнопки; тексты/изображения не копируем. Бизнес-логику/API не менять. Токены и примитивы: `docs/DESIGN.md` §2–§6, `components/ui/grid.tsx`, `Button`, `Badge`, `Countdown`. Все строки — ключи `landing.*` в `messages/en.json`.

## Композиция (рамка 1200 px, всё на линиях `#3B3B3B`)
```
┌ Шапка 64px: [Wordmark] | Tournaments | Leaderboard | Rules ........ [ Sign in ] (лайм, во всю высоту) ┐
├────────────────────────────────────────────────────────────┤
│ HERO — LineGrid 2 колонки (md+), 1 колонка на mobile        │
│  ячейка A: H1 «Pick. Survive. Win.» (90/90, лаймовая точка) │  ячейка B: 3 крупных числа-факта
│            body 20/30 muted                                 │   (напр. «512 players», «1 000 USDT»,
│            [ Go to tournaments ] (lime)  [ How it works ]   │    «5 matches») — реальные данные, tabular-nums
│            (secondary: рамка лайм)                          │
├────────────────────────────────────────────────────────────┤
│ LIVE TOURNAMENTS — заголовок H2 52/52, затем строки         │
│  GridRow: [ дата/спорт (label-data) ][ название ][ игроки ][ призовой пул USDT ][ countdown ][ Join ]
│   как «Future matches» Olympiq; hover строки — olive #212514│
├────────────────────────────────────────────────────────────┤
│ HOW IT WORKS — H2 + LineGrid 3 колонки                      │
│   ячейка: крупная лаймовая цифра 120px «1» / «2» / «3»      │
│   заголовок + 1 строка текста (как «Mindset»)               │
└ Футер на линиях ───────────────────────────────────────────┘
```
- **Hero без фото.** Фон `#0E0E0E`; крупная типографика и линии — достаточно. Если Owner даст собственный монохромный ассет (≤200 КБ, webp/avif) — кладётся в ячейку B вместо чисел. Файл `hero-bg.webp` прежнего стиля **удалён**.
- Единственный лайм-CTA в hero — «Go to tournaments»; вторая кнопка — secondary.
- Строка турнира (md+): 6 ячеек в ряд; mobile: столбец внутри одной ячейки — название, под ним label-data (спорт · дата), затем «Players» / «Prize pool» двумя колонками, countdown и кнопка на всю ширину. Призовой пул — белый или лайм, `tabular-nums`, USDT.
- LIVE-бейдж — только для реально `RUNNING` турнира, статичный. Строк на главной — до 4, ниже ссылка «See all tournaments».
- Шаги: `step1` Choose / `step2` Confirm / `step3` Watch the result (тексты из прежних ключей `landing.step*`).

## Удалено (было в прежней спеке/прототипе, в Olympiq нет)
Пилюля «Season 1 · Free to play · Real prizes» · `hero-bg.webp` и градиентное затемнение · gold на призовом пуле · glow · превью-карточка «Confirmed pick» и стопка превью · карточки турниров со скруглением · тост челленджа · счётчики LP/LVL/колокольчик.

## Состояния
| Состояние | Поведение |
|---|---|
| loading | skeleton 3 строк турниров по форме (линии остаются), hero рендерится сразу |
| empty | вместо строк одна ячейка: «No tournaments are running right now.» + ссылка «See all tournaments» |
| error API | ячейка с `ErrorState` и «Try again»; hero цел |
| deadline passed | `Countdown` = «Picks closed» (`data-state="locked"`, muted); кнопка ведёт в турнир, не disabled |
| eliminated (для вошедшего) | в строке статус «Out» (danger-текст + иконка) вместо «Join»; кнопка «See leaderboard» |
| offline | `OfflineBanner`; таймеры по серверному смещению |
| mobile | H1 clamp 44 px, CTA в столбик на ≤479, без горизонтального скролла |

## Что сохранить (data-testid)
`tournament-card`, `tournament-name`, `tournament-prize`, `tournament-status`, `tournament-alive`, `header-signin`, `header-avatar`, `site-footer`, `live-badge`.
