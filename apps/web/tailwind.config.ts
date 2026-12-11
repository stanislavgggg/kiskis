import type { Config } from 'tailwindcss';
import animate from 'tailwindcss-animate';
import preset from './tailwind.preset';

// Токены LastPick — в tailwind.preset.ts (копия docs/design/tailwind-preset.ts).
const config: Config = {
  presets: [preset as Config],
  content: ['./app/**/*.{ts,tsx}', './components/**/*.{ts,tsx}'],
  plugins: [animate],
};
export default config;
