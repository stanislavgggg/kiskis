# Игрок: сетка турнира и live (GGG-166 → GGG-99, SPEC §11.1–11.3)

Визуальная система — Olympiq/LastPick (`docs/DESIGN.md`, `tokens.json`): графит, линии 1 px, radius 0, один лайм, без glow/градиентов/теней. Данные — `GET /api/tournaments/:id/grid`, `.../rounds/:roundId/picks`, SSE `.../live` (`API_CONTRACT.md` §2.1). Бизнес-логику (фаза, исход, итог) экран **не вычисляет**: берёт `phase`, `holdReason`, `picksOpen`, `picksRevealed`, `my.*.outcome/result` из снимка. Все строки — ключи next-intl (§7 ниже), не хардкодить.

Страница `/tournaments/[slug]` (раньше — карточка турнира) становится экраном **Bracket**; форма прогноза `/tournaments/[slug]/play` остаётся и открывается кнопкой из активного раунда.

## 1. Каркас (mobile-first, 360–430 px)
```
┌──────────────────────────────┐
│ LastPick                  (A)│  шапка 64 px (как везде)
├──────────────────────────────┤
│ Weekend Football Cup.        │  H1 (mobile 32/32, точка лайм)
│ FOOTBALL · RUNNING           │  DataLabel: sport · статус (реальные данные)
├──────────────────────────────┤
│ 128 of 512 still in   500 USDT│  GridRow: aliveCount/totalCount | prizePool
│ ▓▓▓▓░░░░░░░░                 │  Progress, лайм
├──────────────────────────────┤
│ ◉ Updated 4 s ago            │  LiveStatus (§3), 14 px muted
├──────────────────────────────┤
│ ‹ Round 1 ✓ │ Round 2 ✓ │ Round 3 ● │ Round 4 │   RoundTabs (scroll-x, sticky под шапкой)
├──────────────────────────────┤
│ … секция выбранного раунда … │  §2
├──────────────────────────────┤
│ Upcoming matches             │  §4
├──────────────────────────────┤
│ Tournaments│Leaderboard│Rules│  таб-бар
└──────────────────────────────┘
```
- **RoundTabs** — переключатель раундов (радиогруппа, стрелки). Вкладка: «Round N» + иконка итога **моего** раунда (`result`): `check` SURVIVED/WON, `x` ELIMINATED/BANNED, `minus` OUT, ничего — PENDING. По умолчанию выбран `currentRoundId`; у `FINISHED` — последний рассчитанный. Выбор хранится в `?round=`.
- **≥md (bracket-like):** все раунды колонками слева направо в одной `LineGrid` (колонка = раунд, ширина 280 px, горизонтальный скролл с липкой шапкой колонок); колонка текущего раунда отмечена лаймовой верхней линией 2 px и подписью-иконкой, не заливкой. Соединительных линий-«скобок» нет — порядок задаёт `index`, а не дерево (раунды линейные, не пары).
- Выбывший (`my.status = ELIMINATED`) видит ту же сетку в режиме просмотра: вверху ячейка «Your tournament ended in round 2» (нейтральный тон, §6), раунды после выбытия у него — `OUT`, исходы `NOT_IN_PLAY`.
- Гость (нет сессии): `my = null` — без блоков «мой пик»; над сеткой ячейка с CTA «Sign in to join».

## 2. Секция раунда
```
┌──────────────────────────────┐
│ Round 3                      │  H2 (mobile 24/28)
│ ┌ phase ───────────────────┐ │  ячейка статуса раунда
│ │ ◔ Picks close in 02:14:09│ │  OPEN: LockTimer; ссылка на lockAt «Sat 12 Dec, 15:00»
│ └──────────────────────────┘ │
│ 4 matches · 120 picks made   │  до lockAt — только число прогнозов (picks.total)
├──────────────────────────────┤
│ MatchRow ×N (§2.1)           │
├──────────────────────────────┤
│ Round result (SETTLED)       │  §2.3
│ [ Make your picks ]          │  primary, только phase=OPEN и я в игре
└──────────────────────────────┘
```
### 2.1 Фазы раунда (`phase`) — что видно
| Фаза | Заголовок-ячейка | Иконка Lucide | Цвет | Остальное |
|---|---|---|---|---|
| `OPEN` | «Picks open» + `LockTimer` (`>1h` muted, `<1h` warning, `<5m` danger, без пульса) | `timer` | нейтральный | форма прогноза доступна; чужие пики скрыты, есть число прогнозов |
| `ON_HOLD` | «Round on hold» + причина (§5) | `pause-circle` | warning, тонкая рамка | «Nobody is eliminated until the organisers decide.» Если `picksOpen` — рядом таймер и кнопка прогноза |
| `CLOSED` | «Picks closed — waiting for results» | `lock` | muted | пики других раскрыты (если `picksRevealed`), таймера нет |
| `SETTLED` | «Round settled» + «N through · M out» | `check-circle` | success у «through», danger у «out» (только текст+иконка) | итог раунда §2.3 |
Турнир `FINISHED`: все не рассчитанные раунды — `CLOSED` без таймера; вверху ячейка «Tournament finished» + победители (`publicName`, лайм-бейдж WINNER).

### 2.2 MatchRow (строка матча; не карточка в карточке — `GridRow` на линиях)
```
┌──────────────────────────────┐
│ Premier League · Sat 15:00   │  12/14 px muted; время в TZ пользователя
│ (◉) Arsenal        2         │  TeamLogo 32 px, счёт tabular-nums 20/600
│ (◉) Chelsea        1         │
│ [● Live 67′]  Score updates every few minutes   │  статус-бейдж + подпись (только LIVE)
│ ───────────────────────────  │
│ Your pick: Arsenal (1)  ◔ Pending │  мой пик + исход
│ Picks: 1 · 62%  X · 18%  2 · 20%  │  только если picksRevealed (§4.3 пики)
└──────────────────────────────┘
```
- **Статус матча** — `Badge` плоский (рамка + иконка + текст, не только цвет):
  | `status` | Бейдж | Иконка | Правило |
  |---|---|---|---|
  | `SCHEDULED` | «Sat 15:00» (время, не слово) | `clock` | счёта нет, вместо него «—» |
  | `LIVE` | «Live» | `radio` статичная | success; **счёт — промежуточный**, рядом `status.liveNote`; исход пика остаётся `Pending` |
  | `FINISHED` | «Full time» | `flag` | финальный счёт, победитель (жирнее), при ничьей — «Draw» |
  | `CANCELLED` | «Cancelled» | `ban` | счёт скрыт, строка приглушена (`text-muted`), зачёркивания нет; пояснение §5 |
  | перенос (`originalStartsAt ≠ startsAt`, не отменён) | «Moved» + новое время; старое — отдельной строкой «was Fri 20:00» muted (не зачёркиваем: читаемость) | `calendar-clock` | пояснение §5 |
  Статуса `postponed` в данных нет: «postponed» игроку — это перенос времени (`Moved`) или паузу раунда.
- **Мой пик/исход (`my.outcome`)** — всегда иконка + текст:
  | `outcome` | Текст | Иконка/цвет |
  |---|---|---|
  | `CORRECT` | «Correct» | `check`, success |
  | `WRONG` | «Wrong» | `x`, danger |
  | `MISSED` | «No pick — out» | `x`, danger (поясняется §5) |
  | `VOID` | «Void — not counted» | `ban`, muted |
  | `PENDING` | «Pending» | `hourglass`, warning; при LIVE — «Pending final result» |
  | `OPEN` | «Pick now» | кнопка-ссылка на `/play` |
  | `NOT_IN_PLAY` | «—» | muted, строка «You were out by this round» один раз в шапке секции, не в каждой строке |
  Мой пик показывается как команда + (1/X/2), у баскетбола X не рендерится.
- Пики других (`picks.HOME/DRAW/AWAY`) — тонкая трёхсегментная полоса (`Progress`-подобная, лайм/белый/muted — различимы подписью процентов, не цветом) только при `revealed = true`; иначе вместо неё строка «Others’ picks open at 15:00» с иконкой `eye-off` (не показываем пустую полосу и не «0%»).

### 2.3 Итог раунда (SETTLED) — `RoundResultPanel`
Ячейка: «Round 3 settled · 96 through · 32 out · 0 removed» (`removed` — только если `bannedCount > 0`); мой итог (`my.rounds[].result`):
- `SURVIVED` «You’re through to round 4», `WON` «You won the tournament» (лайм WINNER-бейдж), `ELIMINATED` нейтрально «You’re out after round 3. See the leaderboard.» + CTA `seeLeaderboard`, `BANNED` «Your account was removed in this round.» (danger-иконка, без вины), `PENDING` — панели нет, `OUT` — «You weren’t in this round.».
- Если исход изменился после пересчёта, отдельной пометки «пересчитано» нет (SPEC §11.3: причину override публично не сообщаем); таблица просто обновляется, а `aria-live=polite` объявляет «Your result for round 3 changed: you’re through».

## 3. Live-обновление и соединение
**LiveStatus** — одна строка под шапкой турнира (не бейдж; обычное состояние — просто текст, чтобы не выдумывать телеметрию):
| Состояние | Что показываем | Иконка |
|---|---|---|
| Поток идёт (SSE или polling — для игрока одинаково) | «Updated 4 s ago» — счётчик от последнего события/`ping`/ответа `grid` (тикает раз в секунду; >60 с — «1 min ago») | `refresh-cw` статичная, muted |
| Идёт повторное подключение (>10 с тишины) | «Reconnecting…» + то же «Last update 40 s ago» | `refresh-cw`, вращается (процесс в полёте), при `prefers-reduced-motion` — статичная |
| **Связь потеряна** (offline или 3 ошибки polling подряд) | Sticky `OfflineBanner` info: «Connection lost. Showing data from 14:32. Picks can’t be saved.» + кнопка «Try again» | `wifi-off` |
| Возврат | Баннер уходит, строка «Updated just now», toast не нужен | — |
- Fallback SSE→polling **молчаливый** (SPEC §11.1 п.4): индикатор не меняется, лишних ошибок нет.
- Изменение приходит → затронутая ячейка подсвечивается на 1.5 с фоном `olive` (плоская заливка, без анимации контура), `aria-live=polite` объявляет только значимое: «Arsenal 2–1 Chelsea», «Round 3 settled», «Round 3 on hold». Дребезг счёта 1/с не объявляем (debounce 5 с).
- Под живым счётом (только у `LIVE`) подпись `live.scoreNote`: «Score updates every few minutes.» — без обещания «real time».
- Таймер: считает по серверному времени (смещение из `X-Server-Now`/`serverNow`); на 0 — мгновенно «Picks closed», форма disabled, затем данные подтягиваются событием. `role=timer`, `aria-live=off`, объявления на 1 ч / 5 мин / closed.
- `prefers-reduced-motion`: вращение иконки и подсветка отключены, остаётся текстовое «Updated …».

## 4. Ближайшие матчи и пики игроков
### 4.1 Upcoming matches (на основе той же сетки)
Секция под раундом: матчи `LIVE` и `SCHEDULED` текущего и следующих раундов по `startsAt`, до 5, «Show all» разворачивает. Строка — упрощённая MatchRow (команды, время/счёт, бейдж, раунд — «Round 3»). `LIVE` всегда сверху. Пусто — «No upcoming matches in this tournament.» Общая лента всех турниров — на главной (`/api/public/matches/upcoming`), здесь не дублируется.

### 4.2 Пики других игроков (вкладка «Picks» в секции раунда)
Переключатель в секции раунда: `Matches | Players’ picks`.
- **Скрыто** (`revealed = false`: до `lockAt`, при паузе, после переноса в будущее): `EmptyState` иконка `eye-off`, «Players’ picks open when picks close» + «Sat 12 Dec, 15:00» и число прогнозов «120 picks made». Распределения 1/X/2 нет нигде (в т.ч. в MatchRow).
- **Раскрыто:** таблица `Player | pick per match… | Round result`; на mobile — `GridRow` на игрока: имя (`publicName`, моя строка закреплена сверху с пометкой «You», лайм-текст), ниже ряд чипов 1/X/2 по матчам в порядке матчей (чипы — плоские квадраты 28 px с цифрой; правильный — иконка `check`, неверный — `x`, ждёт — пусто/`hourglass`), справа итог. Пагинация «Load more» (курсор), по 25 строк. Имя игрока — только `publicName`; email/ID не показываем нигде.
- Состояния: loading — 6 skeleton-строк; error — `ErrorState` на блок + Try again (сетка остаётся); пусто при раскрытии — «Nobody made picks in this round.»

## 5. Пояснения edge cases (простой текст, SPEC §11.3)
Правило показа: пояснение — **inline под затронутым элементом** (строка 14 px muted с иконкой `info`, не тост и не tooltip), для mobile не прячется. Текст всегда «что произошло → как повлияло на выживание».
| Условие | Где | Текст (ключ → en) |
|---|---|---|
| Матч `CANCELLED` | под MatchRow | `explain.matchCancelled` «This match was cancelled. It doesn’t count: no pick needed, and it doesn’t affect who survives.» |
| Матч перенесён | под MatchRow | `explain.matchMoved` «Moved from {from} to {to}. It still counts, and your pick stays.» |
| Раунд `ON_HOLD / ALL_CANCELLED` | ячейка фазы | `explain.holdAllCancelled` «All matches in this round were cancelled, so nobody is out. The organisers will set a new deadline.» |
| Раунд `ON_HOLD / MATCH_MOVED` | ячейка фазы | `explain.holdMatchMoved` «A match was moved to before the deadline. The round stays open for review, nobody is out, and your picks are kept.» |
| Раунд перенесён (`postponedAt`, `OPEN`) | ячейка фазы | `explain.roundPostponed` «New deadline: {lockAt}. Your picks are kept and you can change them until then.» |
| Ничья (`winner = DRAW`, футбол) | под финальным счётом | `explain.draw` «Draw. Only players who picked X go through; picks for 1 and 2 are wrong.» |
| Баскетбол | под полосой выбора и в Rules-ссылке | `explain.noDraw` «Basketball has no draws, overtime counts. There is no X.» |
| Мой исход `MISSED` | под MatchRow и в итоге раунда | `explain.missed` «No pick before the deadline — that eliminates you from the round.» |
| Матч `LIVE` | под счётом | `explain.live` «Live score is temporary. Only the final result decides your pick.» |
| Пики скрыты после паузы | в «Players’ picks» | `explain.picksHiddenAgain` «Picks are hidden again until the new deadline.» |
Пояснения свёрнуты в один общий блок «What does this mean?» (`Collapsible`, закрыт) **только** в десктопной шапке раунда для повторяющихся правил; индивидуальные пояснения (отмена/перенос/MISSED) видны сразу.

## 6. Состояния экрана
| Состояние | Поведение |
|---|---|
| Loading | Skeleton по форме: шапка турнира + 3 строки MatchRow; `aria-busy`, показ с задержкой 150 мс; при повторном открытии — кеш последнего снимка + «Updated …» |
| Empty: у турнира нет раундов (RUNNING/OPEN без раундов) | EmptyState `calendar-x`: «Rounds are not announced yet.» / «Check back soon — the first round appears here.» |
| Empty: раунд без матчей | Не бывает у опубликованного; при появлении — «No matches in this round.» |
| Error: не загрузился снимок | `ErrorState` на весь экран: «Can’t load the tournament.» / Try again; при 404 — «Tournament not found.» + ссылка «All tournaments» |
| Error: `TOO_MANY_STREAMS` | Без UI-ошибки: тихий polling (SPEC §11.1) |
| Deadline passed | Таймер → «Picks closed», кнопка прогноза disabled; пики появляются без перезагрузки при `picksRevealed` |
| Eliminated | Ячейка «You’re out after round {n}. You can still follow the tournament.» + CTA «See leaderboard»; без «you lost» |
| Banned | Alert danger «Your account can’t submit picks.»; сетка читается |
| Offline | `OfflineBanner` §3, данные из кеша, кнопки действия disabled |
| Tournament FINISHED | см. §2.1; таймеров нет, пики раскрыты |

## 7. Компоненты и ключи
Новые компоненты (поверх shadcn/ui, tokens без изменений): `TournamentBracket` (раунды-колонки ≥md), `RoundTabs`, `RoundPhasePanel`, `MatchRow`, `MatchStatusBadge`, `MyOutcome`, `PickSplitBar`, `RoundResultPanel` (есть), `LiveStatus`, `ConnectionBanner` (= `OfflineBanner` variant), `PlayersPicksTable`, `ExplainNote` (иконка `info` + текст), `UpcomingMatches`. Хук `useTournamentLive(id)` — вне дизайна (транспорт SPEC §11.1).

Namespaces `messages/en.json` (правило `namespace.screen.element`, ICU plural):
- `grid.*`: `title`, `roundN` («Round {n}»), `matchesCount`, `picksMade`, `stillIn`, `through`, `out`, `removed`, `phase.open|onHold|closed|settled`, `picksCloseIn`, `picksClosed`, `upcomingTitle`, `upcomingEmpty`, `showAll`, `emptyTitle|emptyBody`, `errorTitle|errorBody`, `notFound`, `eliminatedBanner`, `finishedBanner`, `guestCta`.
- `outcome.*`: `correct`, `wrong`, `missed`, `void`, `pending`, `pendingFinal`, `open`, `notInPlay`, `noPick`, `yourPick`.
- `roundResult.*` (расширение): `survived|won|eliminated|banned|out` для итога раунда.
- `live.*`: `updatedAgo` («Updated {seconds, plural, one {# second} other {# seconds}} ago»), `updatedJustNow`, `reconnecting`, `lastUpdate`, `connectionLost`, `retry`, `scoreNote`, `matchLive`, `matchFinished`, `matchCancelled`, `matchMoved`, `announce.*`.
- `picksView.*`: `tabMatches`, `tabPlayers`, `hiddenTitle`, `hiddenBody`, `opensAt`, `emptyRevealed`, `loadMore`, `you`.
- `explain.*`: ключи из §5.

## 8. Доступность и i18n
- Статус — иконка + текст везде (§2.2); контраст ≥ AA по §2.4 DESIGN.md; цель касания ≥44 px (RoundTabs, строки с действиями).
- RoundTabs — `role=tablist`/радиогруппа со стрелками; MatchRow — `article` с `aria-label` «Arsenal vs Chelsea, live, 2–1».
- Запас ширины +30 % (названия команд до 2 строк, `min-w-0`), время локализуется `Intl.DateTimeFormat`, числа — `tabular-nums`.
