import type { Config } from 'tailwindcss';

/**
 * Tailwind preset LastPick v2 (GGG-92, референс Olympiq): mobile-first, тёмная тема по умолчанию.
 * Копия этого файла — apps/web/tailwind.preset.ts (держим идентичными).
 * Цвета берутся из CSS-переменных (globals.css; значения — tokens.json -> shadcnVars).
 * Радиус 0 везде; тени и glow убраны; золота нет; акцент один — лайм.
 * Шрифт: Inter (ось opsz = «Inter Display» на крупных кеглях) через next/font (--font-sans).
 */
const hsl = (v: string) => `hsl(var(${v}) / <alpha-value>)`;

const preset: Partial<Config> = {
  darkMode: ['class', '[data-theme="dark"]'],
  theme: {
    screens: { sm: '480px', md: '768px', lg: '1024px', xl: '1280px' },
    container: {
      center: true,
      padding: { DEFAULT: '1rem', md: '1.5rem' },
      screens: { lg: '1024px', xl: '1200px' },
    },
    extend: {
      colors: {
        line: hsl('--line'),
        border: hsl('--line'),
        input: hsl('--input'),
        ring: hsl('--ring'),
        background: hsl('--background'),
        foreground: hsl('--foreground'),
        primary: {
          DEFAULT: hsl('--primary'),
          hover: hsl('--primary-hover'),
          foreground: hsl('--primary-foreground'),
        },
        secondary: { DEFAULT: hsl('--secondary'), foreground: hsl('--secondary-foreground') },
        destructive: { DEFAULT: hsl('--destructive'), foreground: hsl('--destructive-foreground') },
        muted: { DEFAULT: hsl('--muted'), foreground: hsl('--muted-foreground') },
        accent: { DEFAULT: hsl('--accent'), foreground: hsl('--accent-foreground') },
        popover: { DEFAULT: hsl('--popover'), foreground: hsl('--popover-foreground') },
        card: { DEFAULT: hsl('--card'), foreground: hsl('--card-foreground') },
        olive: hsl('--olive'),
        success: hsl('--success'),
        warning: hsl('--warning'),
        info: hsl('--info'),
        attention: hsl('--attention'),
        selected: hsl('--selected'),
        'line-strong': hsl('--line-strong'),
      },
      // Радиус 0 для всех компонентов; круглые элементы (аватар, точка) — `rounded-full`.
      // sm/md/lg читают переменные: у игрока 0 (:root), в админке 3/4/6px (.admin-theme, GGG-157).
      borderRadius: {
        none: '0',
        sm: 'var(--radius-sm, 0px)',
        md: 'var(--radius-md, 0px)',
        lg: 'var(--radius-lg, 0px)',
        xl: '0',
        '2xl': '0',
      },
      fontFamily: {
        sans: ['var(--font-sans)', 'Inter', 'system-ui', 'sans-serif'],
        mono: ['ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
      },
      fontSize: {
        // Olympiq: H1 90/90, H2 52/52 (на mobile — clamp), body 20/30, nav 16, button 18, data-label 14.
        display: [
          'clamp(2.75rem, 1.2rem + 7.4vw, 5.625rem)',
          { lineHeight: '1', fontWeight: '700' },
        ],
        h2: ['clamp(2rem, 1rem + 4vw, 3.25rem)', { lineHeight: '1', fontWeight: '700' }],
        'body-lg': [
          'clamp(1.125rem, 1.05rem + 0.35vw, 1.25rem)',
          { lineHeight: '1.5', fontWeight: '500' },
        ],
        'num-md': ['clamp(2rem, 1.4rem + 2.6vw, 3rem)', { lineHeight: '1', fontWeight: '700' }],
        'num-xl': ['clamp(4rem, 2rem + 8vw, 7.5rem)', { lineHeight: '1', fontWeight: '700' }],
      },
      letterSpacing: { label: '2.8px' },
      boxShadow: { DEFAULT: 'none', sm: 'none', md: 'none', lg: 'none', xl: 'none', '2xl': 'none' },
      height: {
        row: 'var(--admin-row-h, 36px)',
        control: 'var(--admin-control-h, 32px)',
        topbar: 'var(--admin-topbar-h, 48px)',
      },
      minHeight: { touch: '44px', button: '46px' },
      minWidth: { touch: '44px' },
      keyframes: { shimmer: { '100%': { transform: 'translateX(100%)' } } },
      animation: { shimmer: 'shimmer 1.4s infinite' },
    },
  },
};

export default preset;
