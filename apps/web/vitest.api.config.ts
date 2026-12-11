import { defineConfig } from 'vitest/config';

/**
 * Backend QA API-набор (GGG-18). Не входит в `pnpm test` (нужно окружение): `pnpm test:api` с `QA_BASE_URL`.
 * Тесты меняют общее состояние окружения (seed, Clock) — строго последовательно.
 */
export default defineConfig({
  test: {
    name: 'api-qa',
    include: ['tests/api/**/*.test.ts'],
    exclude: ['tests/api/**/*.tmp.test.ts'],
    pool: 'forks',
    poolOptions: { forks: { singleFork: true } },
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
