import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  esbuild: { jsx: 'automatic' },
  resolve: { alias: { '@': fileURLToPath(new URL('.', import.meta.url)) } },
  test: {
    name: 'web',
    include: [
      'server/**/*.test.ts',
      'app/**/*.test.ts',
      'lib/**/*.test.ts',
      'components/**/*.test.tsx',
      'components/**/*.test.ts',
    ],
    // Тесты ходят в одну реальную БД (DATABASE_URL, миграции применены) — файлы последовательно.
    // (в проекте воркспейса fileParallelism не действует — singleFork гонит файлы последовательно)
    pool: 'forks',
    poolOptions: { forks: { singleFork: true } },
    testTimeout: 20_000,
  },
});
