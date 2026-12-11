import { defineConfig } from 'vitest/config';
export default defineConfig({
  test: {
    name: 'engine',
    include: ['src/**/*.test.ts'],
    // Интеграционные тесты ходят в одну реальную БД — файлы последовательно.
    pool: 'forks',
    poolOptions: { forks: { singleFork: true } },
    testTimeout: 20_000,
  },
});
