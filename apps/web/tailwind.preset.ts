import type { Config } from 'tailwindcss';

/**
 * Tailwind preset LastPick (mobile-first, тёмная тема по умолчанию).
 * Подключение: `presets: [require("../../docs/design/tailwind-preset")]` или копия в packages/shared/ui.
 * CSS-переменные (см. tokens.json -> shadcnVars) кладутся в globals.css:
 *   :root { dark-значения }  .light { light-значения }
 * Тёмная тема — по умолчанию, поэтому :root содержит тёмную палитру.
 * Шрифт: Inter через next/font (--font-sans). Моно — системный, только для адресов/кодов; числа — `tabular-nums`.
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
        line: { DEFAULT: 'var(--line)', strong: 'var(--line-strong)' },
        border: 'var(--line)',
        input: hsl('--input'),
        ring: hsl('--ring'),
        background: hsl('--background'),
        foreground: hsl('--foreground'),
        primary: { DEFAULT: hsl('--primary'), foreground: hsl('--primary-foreground') },
        secondary: { DEFAULT: hsl('--secondary'), foreground: hsl('--secondary-foreground') },
        destructive: { DEFAULT: hsl('--destructive'), foreground: hsl('--destructive-foreground') },
        muted: { DEFAULT: hsl('--muted'), foreground: hsl('--muted-foreground') },
        accent: { DEFAULT: hsl('--accent'), foreground: hsl('--accent-foreground') },
        popover: { DEFAULT: hsl('--popover'), foreground: hsl('--popover-foreground') },
        card: { DEFAULT: hsl('--card'), foreground: hsl('--card-foreground') },
        dim: hsl('--dim'),
        gold: hsl('--gold'),
        success: hsl('--success'),
        warning: hsl('--warning'),
        info: hsl('--info'),
        // Нейтрали обсидиан (GGG-84). Имена graphite-* сохранены для совместимости.
        graphite: {
          950: '#07080A',
          900: '#07080A',
          850: '#111318',
          800: '#161920',
          700: '#1C2028',
          600: '#2A303A',
          500: '#66707E',
          400: '#9AA3AF',
          300: '#C3C9D1',
          200: '#DDE1E6',
          100: '#F2F4F7',
        },
        lime: {
          700: '#4F7208',
          600: '#7FA812',
          500: '#C8F53B',
          400: '#D6F76A',
          300: '#E3FA97',
          200: '#F0FDCB',
        },
      },
      borderRadius: {
        sm: '0.5rem',
        md: '0.625rem',
        lg: 'var(--radius)',
        xl: '1rem',
      },
      fontFamily: {
        sans: ['var(--font-sans)', 'Inter', 'system-ui', 'sans-serif'],
        mono: ['ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
      },
      boxShadow: {
        sm: '0 1px 2px rgba(0,0,0,.4)',
        md: '0 4px 12px rgba(0,0,0,.45)',
        lg: '0 12px 32px rgba(0,0,0,.55)',
        glow: '0 0 0 1px rgba(200,245,59,.5), 0 0 24px rgba(200,245,59,.16)',
      },
      minHeight: { touch: '44px' },
      minWidth: { touch: '44px' },
      keyframes: {
        'pulse-lock': { '0%,100%': { opacity: '1' }, '50%': { opacity: '.55' } },
        shimmer: { '100%': { transform: 'translateX(100%)' } },
      },
      animation: {
        'pulse-lock': 'pulse-lock 1.2s ease-in-out infinite',
        shimmer: 'shimmer 1.4s infinite',
      },
    },
  },
};

export default preset;
