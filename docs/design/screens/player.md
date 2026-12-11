# Экраны игрока (mobile-first, 360–430 px; ≥md — колонка 640 px)

Общий каркас: sticky-хедер (Wordmark слева, аватар → Profile справа), контент, нижний таб-бар `[Tournaments] [Leaderboard] [Rules]` (44 px, активная = лайм-иконка + подпись). Над контентом — `OfflineBanner`, если нет сети. Футер на Rules/Profile: `legal.freeToPlayNotice`.

## 1. Tournaments `/tournaments`
```
┌──────────────────────────────┐
│ LastPick                  (A)│
├──────────────────────────────┤
│ Tournaments                  │
│ ┌──────────────────────────┐ │
│ │ ⚽ Weekend Football Cup   │ │
│ │ [RUNNING]   Prize 500 ◎  │ │  ← Card, prizePool (без «$»-акцента)
│ │ 128 of 512 still in      │ │  ← AliveCounter (Progress lime)
│ │ ▓▓▓▓░░░░░░░░             │ │
│ │ Round 3 · Picks close in │ │
│ │        02:14:09          │ │  ← LockTimer (mono)
│ │ [ Make your picks ]      │ │  ← primary (если joined) / [Join] если нет
│ └──────────────────────────┘ │
│ ┌ 🏀 Hoops Night   [OPEN]  ┐ │
│ │ Starts Sat 18:00 · 40 in │ │
│ │ [ Join tournament ]      │ │
│ └──────────────────────────┘ │
├──────────────────────────────┤
│ Tournaments│Leaderboard│Rules│
└──────────────────────────────┘
```
Компоненты: `Card, Badge(StatusBadge), Progress, Button`. Если игрок уже в другом активном турнире — Join disabled + подпись `tournaments.alreadyInTournament`. FINISHED — свёрнуты, ниже, «Ended».
Состояния: **loading** — 3 skeleton-карточки; **empty** — иконка кубка, «No tournaments yet» / «New ones are coming soon.»; **error** — `ErrorState` + Try again; **offline** — кеш + баннер, Join disabled; **joinError** — toast danger.

## 2. Прогноз `/tournaments/[slug]/play`
```
┌──────────────────────────────┐
│ ← Weekend Football Cup       │
│ Round 3 · 4 matches          │
│ ⏱ Picks close in 02:14:09    │  ← LockTimer sticky под хедером
│ [ALIVE]                      │
├──────────────────────────────┤
│ ┌ Sat 15:00 · Premier League ┐│
│ │ (◉) Arsenal  vs  Chelsea(◉)││  ← TeamLogo 40px, имена до 2 строк
│ │ ┌─────┐ ┌─────┐ ┌─────┐   ││
│ │ │ 1   │ │ X   │ │ 2   │   ││  ← PickToggle, 56px, selected = lime+glow
│ │ └─────┘ └─────┘ └─────┘   ││
│ │ Exact score (optional)     ││
│ │ [ 2 - 1 ]  tiebreaker only ││  ← ScoreInput
│ │ ✔ Pick saved               ││
│ └────────────────────────────┘│
│ ┌ 🏀-матч: только 1 | 2 ─────┐│  ← у баскетбола 2 колонки, X не рендерится
│ └────────────────────────────┘│
├──────────────────────────────┤
│ [ Save picks (3 of 4) ]      │  ← sticky bottom над таб-баром; disabled пока нет выбора
└──────────────────────────────┘
```
Правила: выжить = угадать все не отменённые матчи; не выбран хоть один к lockAt → выбывание — предупреждение под кнопкой `predict.missingPicks`. Отменённый матч: серая карточка «Match cancelled — doesn't count».
Состояния экрана:
- **accepted** — success-галка в карточке + toast «Your pick is in. Good luck.»
- **deadline passed** — LockTimer «Picks closed», PickToggle readonly/серый, кнопка скрыта; баннер info «Waiting for results».
- **eliminated** — вместо формы `RoundResultPanel(eliminated)`: «You're out this round», пояснение, показываем свои прошлые прогнозы (readonly), CTA «See leaderboard».
- **banned** — danger Alert, форма disabled.
- **loading** — skeleton 3 карточек; **empty** (раунд без матчей / раунд ещё не открыт) — «Round hasn't started» / «Matches will appear here.»; **error** — ErrorState; **saveError** — inline под кнопкой + Try again, выбор сохраняется локально; **offline** — кнопка disabled + баннер; **postponed** — info Alert «This round was moved. New close time: …».

## 3. Итог раунда `/tournaments/[slug]/rounds/[n]`
```
Survived:                         Eliminated:
┌──────────────────────────┐      ┌──────────────────────────┐
│        ✔ (success, glow) │      │        ○ (muted)         │
│ You're through!          │      │ You're out this round    │
│ 3 of 3 picks correct     │      │ 2 of 3 picks correct     │
│ [ Next round ]           │      │ [ See leaderboard ]      │
│ results: ✔ ✔ ✔           │      │ results: ✔ ✘ ✔           │
└──────────────────────────┘      └──────────────────────────┘
```
Список матчей раунда: логотипы, счёт (mono), твой выбор и ✔/✘/— (отменён). Вариант **WINNER**: lime glow, «You made it to the end», блок «Add your wallet to receive the prize» → Profile. Вариант **all cancelled/postponed**: info «No one is eliminated. The round will be moved.» Состояния: loading (skeleton), error (retry), «not settled yet» (empty: «Results are on the way»), offline.

## 4. Leaderboard `/leaderboard`
```
┌──────────────────────────────┐
│ Leaderboard                  │
│ [Weekend Football Cup ▾]     │  ← Select турнира (область — ⏳ §9 п.10)
│ 128 of 512 still in          │
│ #  Player        ✔  Rnd  🎯  │
│ 1  Kira_7  🏆WINNER 24  8  3 │
│ 2  mo***@  ALIVE    23  8  2 │
│ 3  Dan     ELIM     20  6  1 │
│ ─────────────────────────────│
│ 57 You     ALIVE    18  6  1 │  ← закреплённая строка игрока
└──────────────────────────────┘
```
Mobile: строка-карточка (ранг, имя, StatusBadge; ниже ✔/раунды/🎯 мелкими). ≥md: `Table`. Порядок: раунды ↓, угаданные ↓, точные skillScore ↓. Пагинация/«Load more». Состояния: loading (skeleton-строки), empty («No players yet»), error, offline (кеш).

## 5. Profile / Wallet `/profile`
```
┌──────────────────────────────┐
│ (A) Kira_7                   │  ← displayName / маска email
│ kira@mail.com  (или «—»)     │
│ Tracking link: spring-promo  │
├──────────────────────────────┤
│ Participation                │
│ Weekend Football Cup [ALIVE] │
├──────────────────────────────┤
│ Prize wallet                 │
│ [ 0x… (mono)             ]   │
│ Crypto address for prize     │
│ payout. Saved addresses are  │
│ not changed on past payouts. │
│ [ Save wallet ]              │
├──────────────────────────────┤
│ Payout                       │
│ Weekend Cup · 500            │
│ [PENDING] «We'll send it     │
│ manually; this can take time»│
│ — или [PAID] on 12 Dec       │
└──────────────────────────────┘
```
Состояния: payout `none` («No prizes yet»), `PENDING`, `PAID`; wallet — invalid (inline), saved (toast), saving; **banned** — Alert «Payouts are unavailable for this account.»; loading/error/offline (поле readonly). Кнопка Sign out внизу (outline).

## 6. Rules `/rules`
Статичная страница: H1, intro, 8 аккордеонов (`Accordion`) — rule1…rule8 (pick 1/X/2; слот 1–5 матчей, выжил = все не отменённые угаданы; пропуск = выбытие; отмена не выбивает; баскетбол без X, с овертаймом; skillScore только тайбрейк; free-to-play без покупок; призы выдаются вручную). Нижний блок `legal.freeToPlayNotice`. Состояния: только статичный контент (ошибок/пустоты нет); offline — доступно из кеша.
