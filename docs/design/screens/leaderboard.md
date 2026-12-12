# Рейтинг `/leaderboard` — спека под Olympiq (`/table`)

Данные — существующий эндпоинт лидерборда; сортировка и скоуп (турнир) не меняются.

## Композиция
```
┌ H2 «Leaderboard» (лаймовая точка) · переключатель турнира (Select, radius 0)            ┐
├──────┬───────────────────────┬─────────┬────────┬────────────┬──────────┤
│ Rank │ Player                │ Correct │ Rounds │ skillScore │ Status   │  ← заголовок: label-data только у реальных колонок
├──────┼───────────────────────┼─────────┼────────┼────────────┼──────────┤
│  1   │ name                  │   14    │   5    │   2        │ ALIVE    │  ← строки на линиях, hover olive, tabular-nums
│ ...                                                                              │
│ ▌ 37 │ You (displayName)     │   …     │        │            │ ELIMINATED│ ← своя строка: olive-заливка + лаймовая левая полоса 2px, закреплена снизу
└──────┴───────────────────────┴─────────┴────────┴────────────┴──────────┘
```
- Топ-3: номер места — лаймовая цифра 48px, остальные — белые. Без медалей/эмодзи.
- Статус: точка + текст (ALIVE success, ELIMINATED danger-текст). Цвет — не единственный носитель.
- Mobile: колонки Rank / Player / Correct, остальное — во второй строке под именем (muted); без горизонтального скролла.

## Удалено
Gold-подсветка лидера · glow · скруглённые карточки-строки · аватары-кружки с рамкой · пилюля «Season».

## Состояния
| loading | skeleton 8 строк на линиях |
| empty | «No players yet» / «Results will appear after the first round.» |
| error | `ErrorState` `leaderboard.loadErrorTitle` + Try again |
| guest | список виден, своей строки нет; призыв «Sign in to see your rank» под таблицей |
| eliminated | своя строка со статусом «Out», подпись «You're out this round» |
| deadline passed | не влияет; бейдж «Picks closed» у выбранного турнира |
| mobile | см. выше |

## Тексты (`leaderboard.*`)
Существующие ключи; добавить `you`, `guestHint`, `scopeTournament` при отсутствии.
