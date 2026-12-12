import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import messages from '../messages/en.json';

// В landing-компонентах `t` — useTranslations('landing'); остальные неймспейсы — tt/tp/ts/tc.
describe('landing: ключи i18n', () => {
  const dir = join(__dirname, '../components/landing');
  const src = readdirSync(dir)
    .filter((f) => f.endsWith('.tsx'))
    .map((f) => readFileSync(join(dir, f), 'utf8'))
    .join('\n');
  const landing = messages.landing as Record<string, string>;

  it('все статические ключи t(...) есть в messages.landing', () => {
    const used = [...src.matchAll(/\bt\('([A-Za-z0-9_]+)'/g)].map((m) => m[1]!);
    expect(used.length).toBeGreaterThan(5);
    expect(used.filter((k) => !(k in landing))).toEqual([]);
  });

  it('шаги How it works (step1..3 Title/Body) существуют', () => {
    for (const n of [1, 2, 3]) {
      expect(landing[`step${n}Title`]).toBeTruthy();
      expect(landing[`step${n}Body`]).toBeTruthy();
    }
  });

  it('players — ICU plural (не «1 players»)', () => {
    expect(landing.players).toMatch(/plural,\s*one/);
  });
});
