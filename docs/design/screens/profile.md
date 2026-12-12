# Профиль `/profile` — спека

Реализация: Frontend Coder (GGG-82.4). Данные — существующие эндпоинты профиля; кошелёк USDT нужен **только** для ручной выплаты админом, автоматизации нет.

## Что в MVP (реализуется сейчас)
```
┌──────────────────────────────┐
│ (Аватар-инициал 64px)  Name  │  ← displayName или «Player #XXXXXX»; email muted; «Member since …»
│                  [Edit profile]│ ← фокус на поле Display name
├ Overview · Wallet · Pick History ┤  ← вкладки (Tabs); только существующие разделы MVP
│ Overview: «My tournaments» (список entry-card: название, статус ALIVE/ELIMINATED/WINNER, раунд),
│           «Prizes» (payout-card: сумма gold, статус PENDING/PAID, paidAt)
│ Wallet:   USDT address + подсказка (формат), [Save], «Saved»
│ Pick History: прогнозы по раундам (если эндпоинта нет — вкладка не показывается)
│ [Sign out]
└──────────────────────────────┘
```
- Структура держится отступами, разделителями и типографикой: **нет сетки одинаковых карточек-метрик**. Overview — два блока-раздела с заголовками (H3), строки списков с `border-b`, без вложенных карточек.
- Вкладки скрываются, если данных нет (никаких пустых заглушек).
- Gold — только суммы призов. Статусы — иконка + текст (`StatusBadge`).

## Phase 2 — НЕ реализуется сейчас (перенос в GGG-59 / GGG-58)
Level & EXP (вкладка, кольцо прогресса вокруг аватара, «All steps», EXP History, Level 0 welcome-модалка), LP-очки и пилюля LVL в шапке, колокольчик уведомлений, Achievements, Points History, Active Limits, Challenges-сводка, «This Season», чип «New», «Repeatable»/«Resets daily». Прототип (`?view=profile|level|welcome`) — референс стиля для будущей реализации; при реализации пройти чеклист заново (группы «Predictions/Profile» — обычные H3, не mono-uppercase; «Next quest / Quests left» — строки, не вложенные карточки).

## Тексты (существующие ключи `profile.*` сохраняются)
Новые: `memberSince` «Member since {date}», `editProfile` «Edit profile», `tabOverview` «Overview», `tabWallet` «Wallet», `tabPicks` «Pick history», `anonymousName` «Player #{id}».

## Состояния
| loading | skeleton: аватар + 2 строки + список (по форме) |
| empty | «No tournaments yet» / «Join one and your picks will show up here.» + CTA «Browse tournaments» (`profile.emptyTitle/emptyBody/browseTournaments`) |
| error | `ErrorState` «We couldn't load your profile» + Try again (`profile-error`) |
| guest | `profile-sign-in`: «Sign in to see your profile» + кнопка «Sign in» |
| banned | `banned-notice`, формы disabled, данные видны |
| eliminated | в entry-card — статус «Out» (danger минимальный), CTA «See leaderboard», без «you lost» |
| wallet invalid / saved | inline-ошибка Zod под полем / «Saved» success |
| mobile | вкладки — горизонтальный скролл без обрезания фокуса; аватар 56 px; кнопки на всю ширину |

## Что сохранить (data-testid)
`profile-page`, `profile-form`, `display-name-input`, `public-name`, `wallet-section`, `wallet-input`, `wallet-needed`, `profile-save`, `entries-section`, `entry-card`, `payout-card`, `no-payouts`, `banned-notice`, `profile-error`, `profile-sign-in`, `sign-out`.
