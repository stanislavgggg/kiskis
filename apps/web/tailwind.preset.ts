import type { Config } from 'tailwindcss';

/**
 * Tailwind preset LastPick (mobile-first, тёмная тема по умолчанию).
 * Подключение: `presets: [require("../../docs/design/tailwind-preset")]` или копия в packages/shared/ui.
 * CSS-переменные (см. tokens.json -> shadcnVars) кладутся в globals.css:
 *   :root { dark-значения }  .light { light-значения }
 * Тёмная тема — по умолчанию, поэтому :root содержит тёмную палитру.
 * Шрифты: next/font подставляет --font-sans (Inter) и --font-mono (JetBrains Mono).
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
        border: hsl('--border'),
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
        success: hsl('--success'),
        warning: hsl('--warning'),
        info: hsl('--info'),
        graphite: {
          950: '#0A0C0F',
          900: '#0E1013',
          850: '#16191E',
          800: '#1D2127',
          700: '#2A3039',
          600: '#3A414B',
          500: '#66707E',
          400: '#9AA3AF',
          300: '#C3C9D1',
          200: '#DDE1E6',
          100: '#F2F4F7',
        },
        lime: {
          700: '#5E8A0B',
          600: '#86BC16',
          500: '#B6F23A',
          400: '#C8F76A',
          300: '#DCFA9C',
          200: '#EEFDD0',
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
        mono: ['var(--font-mono)', 'JetBrains Mono', 'ui-monospace', 'monospace'],
      },
      boxShadow: {
        sm: '0 1px 2px rgba(0,0,0,.4)',
        md: '0 4px 12px rgba(0,0,0,.45)',
        lg: '0 12px 32px rgba(0,0,0,.55)',
        glow: '0 0 0 1px rgba(182,242,58,.5), 0 0 24px rgba(182,242,58,.18)',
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
