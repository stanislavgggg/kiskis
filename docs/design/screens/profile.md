# Профиль `/profile` — спека под Olympiq

Реализация: Frontend Coder (GGG-82.4). Данные — существующие эндпоинты; USDT-кошелёк нужен только для **ручной** выплаты админом.

## Композиция (на линиях сетки, без карточек в карточках)
```
┌ Заголовок-ячейка: [аватар-квадрат 64px, инициал] Name (H2) · email muted · «Member since …»   [Edit profile] ┐
├ Tabs: Overview | Wallet | Pick History  (активный — лаймовый текст + подчёркивание 2px, без пилюль) ┤
│ Overview: LineGrid 3 колонки (1 на mobile) — статистика в ячейках:
│   [ Tournaments  12 ] [ Alive now  2 ] [ Best round  7 ]  ← число 48px tabular-nums, подпись muted
│   «My tournaments» — GridRow: название · label-data статус · раунд · кнопка «Open»
│   «Prizes» — GridRow: сумма USDT (белая/лайм) · статус PENDING/PAID · paidAt
│ Wallet:   ячейка: поле USDT + подсказка, [Save], «Saved»
│ Pick History: строки по раундам (если эндпоинта нет — вкладка скрыта)
└ [Sign out] (secondary) ─────────────────────────────────────┘
```
- Показываем только реальные метрики, которые считает существующий API; нет данных — ячейки нет.
- Вкладки без данных скрываются.

## Удалено
Gold на суммах призов · скруглённые карточки entry-card/payout-card (теперь строки) · кольцо прогресса вокруг аватара · Level & EXP, LP/LVL, Achievements, Challenges, Points/EXP History, «This Season», чипы «New/Repeatable» — Phase 2 (GGG-58/59), не делаем.

## Тексты (`profile.*`)
Существующие сохраняются; новые: `memberSince`, `editProfile`, `tabOverview`, `tabWallet`, `tabPicks`, `anonymousName`, `statTournaments`, `statAlive`, `statBestRound`.

## Состояния
| loading | skeleton: заголовок-ячейка + 3 ячейки статистики + 2 строки |
| empty | «No tournaments yet» / «Join one and your picks will show up here.» + «Browse tournaments» |
| error | `ErrorState` «We couldn't load your profile» + Try again |
| guest | «Sign in to see your profile» + лаймовая кнопка «Sign in» |
| banned | `banned-notice` (danger-рамка + иконка), формы disabled, данные видны |
| eliminated | в строке турнира статус «Out» (danger-текст + иконка), CTA «See leaderboard»; без «you lost» |
| deadline passed | в строке турнира «Picks closed» (muted) |
| wallet invalid / saved | inline-ошибка под полем / «Saved» (success) |
| mobile | статистика — 1 колонка, tabs со скроллом, аватар 56 px, кнопки на всю ширину |

## Что сохранить (data-testid)
`profile-page`, `profile-form`, `display-name-input`, `public-name`, `wallet-section`, `wallet-input`, `wallet-needed`, `profile-save`, `entries-section`, `entry-card`, `payout-card`, `no-payouts`, `banned-notice`, `profile-error`, `profile-sign-in`, `sign-out`.
