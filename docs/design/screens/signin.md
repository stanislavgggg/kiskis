# Вход (модалка) `/signin` — спека под Olympiq

Реализация: Frontend Coder (GGG-82.3). Логику Auth.js, провайдеры, callback/redirect, `safeCallbackPath` **не менять** — только подача.

## Композиция
Прямоугольная панель (Radix `Dialog`, `components/ui/dialog.tsx`, radius 0, фон `#1B1B1B`, рамка 1px `#3B3B3B`) по центру **поверх затемнённой главной** (оверлей `bg-background/80`, без blur). Закрытие: ×, клик по фону, Esc → `/`. Прямой заход на `/signin` показывает главную фоном.
```
┌──────────────────────────────┐
│ Wordmark                   × │  ← шапка панели на линии border-b
├──────────────────────────────┤
│ Welcome back                 │  ← H2 (clamp 32px), точка лайм
│ Sign in to LastPick          │  ← muted
│ Email [____________]         │  ← поле radius 0, граница #737373
│ [x] I am 18+ and agree to    │
│     the Terms & Rules        │
│ (инлайн-ошибка чекбокса)     │
│ [ Send magic link ]          │  ← lime, активна всегда
├──────────── or ──────────────┤
│ [ Continue with Google ]     │  ← secondary (рамка лайм)
│ [ Continue with Telegram ]   │
├──────────────────────────────┤
│ 18+ Free-to-play. Play responsibly. │ ← мелкая строка в нижней ячейке
└──────────────────────────────┘
```
## Поведение чекбокса (решение CTO)
Чекбокс обязателен для всех трёх способов. Кнопки **не disabled**; клик без галочки → `signIn` не вызывается, под чекбоксом `role="alert"` «Tick the box to continue.», фокус на чекбокс, `aria-invalid`. Ошибка исчезает при установке галочки.

## Удалено
Blur/glass оверлея · скруглённая карточка · bottom sheet со скруглением (на mobile панель на всю ширину, прямоугольная) · подсказка «No password needed.» · дубль «Free to play».

## Тексты (ключи `auth.*`)
`welcomeBack`, `subtitle`, `emailLabel`, `consent` («I am 18+ and agree to the {link}»), `consentLink` («Terms & Rules»), `consentRequired`, `emailSubmit` («Send magic link»), `or`, `google`, `telegram`, `footnote`. Существующие `errors.*`, `emailSent`, `emailSending`, `noProviders` остаются.

## Состояния
| loading | кнопка email: `emailSending`, disabled только на время запроса |
| sent | вместо формы `role="status"` «Check your inbox. We sent you a sign-in link.» + кнопка закрытия |
| error | `role="alert"` над формой (danger-текст + иконка), поле email сохраняется |
| noProviders | текст `noProviders`, без пустых кнопок |
| mobile | панель на всю ширину, max-h 90dvh со скроллом, поля 16 px, кнопки ≥44 px |
| offline | `errors.network`, повтор |

## Что сохранить (data-testid)
`signin-card`, `email-form`, `email-input`, `email-submit`, `email-sent`, `signin-error`, `google-signin`, `telegram-widget`, `consent-checkbox`, `consent-error`, `signin-close`.
