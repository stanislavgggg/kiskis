import type { Config } from 'tailwindcss';
import animate from 'tailwindcss-animate';

// Токены бренда (графит + лайм) — задача UI/UX Designer; здесь только shadcn-базис.
const config: Config = {
  darkMode: 'class',
  content: ['./app/**/*.{ts,tsx}', './components/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        background: 'hsl(var(--background))',
        foreground: 'hsl(var(--foreground))',
        primary: { DEFAULT: 'hsl(var(--primary))', foreground: 'hsl(var(--primary-foreground))' },
        muted: { DEFAULT: 'hsl(var(--muted))', foreground: 'hsl(var(--muted-foreground))' },
        border: 'hsl(var(--border))',
      },
      borderRadius: { lg: 'var(--radius)' },
    },
  },
  plugins: [animate],
};
export default config;
