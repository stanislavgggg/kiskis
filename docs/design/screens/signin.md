# Вход (модалка) `/signin` — спека

Реализация: Frontend Coder (GGG-82.3). Логику Auth.js, провайдеры, callback/redirect, `safeCallbackPath` **не менять** — только подача.

## Композиция
Диалог (Radix `Dialog`, `components/ui/dialog.tsx`) поверх **размытой** главной: оверлей `bg-background/70 backdrop-blur-sm` (blur мотивирован — фокус на форме; других blur/glass нет). Закрытие: кнопка × (`aria-label` `common.close`), клик по фону, Esc → возврат на `/`. Прямой заход на `/signin`: страница рендерит главную как фон + открытую модалку (или то же содержимое в центрированной карточке без главной, если SSR фона сложен) — вид одинаковый.
```
┌──────────────────────────────┐
│ ×                            │
│   (Wordmark)                 │
│   Welcome back               │  ← H2, без подзаголовков-слоганов
│   Sign in to LastPick        │  ← muted
│   Email [____________]       │
│   [x] I am 18+ and agree to  │
│       the Terms & Rules      │  ← «Terms & Rules» → /rules (новая вкладка нет, тот же таб)
│   (инлайн-ошибка чекбокса)   │
│   [ Send magic link ]        │  ← lime, активна всегда
│   ───────── or ─────────     │
│   [ Continue with Google ]   │  ← secondary
│   [ Continue with Telegram ] │  ← secondary / виджет Telegram
│   18+ Free-to-play prediction game. Play responsibly. │ ← мелкая строка
└──────────────────────────────┘
```
## Поведение чекбокса (решение CTO, smell #7)
Чекбокс обязателен для **всех трёх** способов. Кнопки **не disabled**. Клик по любому способу без галочки → `signIn` не вызывается, под чекбоксом появляется инлайн-ошибка `role="alert"` «Tick the box to continue.», фокус на чекбокс, `aria-invalid`. Ошибка пропадает при установке галочки. Telegram-виджет — скрипт-кнопка Telegram: пока галочки нет, поверх виджета прозрачный перехватчик клика показывает ту же ошибку (или рендерится собственная кнопка «Continue with Telegram», открывающая виджет после согласия — на усмотрение Coder, при условии той же ошибки).

## Тексты (ключи `auth.*`)
`welcomeBack` «Welcome back» · `subtitle` «Sign in to LastPick» · `emailLabel` «Email» · `consent` «I am 18+ and agree to the {link}» · `consentLink` «Terms & Rules» · `consentRequired` «Tick the box to continue.» · `emailSubmit` «Send magic link» · `or` «or» · `google` «Continue with Google» · `telegram` «Continue with Telegram» · `footnote` «18+ Free-to-play prediction game. Play responsibly.» Существующие `errors.*`, `emailSent`, `emailSending`, `noProviders` остаются.
Подсказки «No password needed.» и дубль «Free to play» из прежнего экрана убираются (повтор кнопки/футера).

## Состояния
| loading | кнопка email: текст `emailSending`, disabled только на время запроса |
| sent | вместо формы `role="status"` «Check your inbox. We sent you a sign-in link.» + кнопка закрытия |
| error | `role="alert"` над формой, тексты `auth.errors.*`; поле email сохраняется |
| noProviders | текст `noProviders`, без пустых кнопок |
| mobile | модалка на ≤479 — bottom sheet на всю ширину (max-h 90dvh, скролл внутри), поля 16 px (без iOS-зума), кнопки ≥44 px |
| offline | ошибка сети `errors.network`, повтор |

## Что сохранить (data-testid)
`signin-card`, `email-form`, `email-input`, `email-submit`, `email-sent`, `signin-error`, `google-signin`, `telegram-widget`. Новые: `consent-checkbox`, `consent-error`, `signin-close`.
