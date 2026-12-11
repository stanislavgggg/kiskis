import { defineConfig, devices } from '@playwright/test';

/**
 * E2E (Playwright) против preview/staging: `E2E_BASE_URL` обязателен.
 * Состояние общее (одна БД окружения), поэтому workers = 1; каждый тест начинает с simulator/seed.
 * Проекты: desktop и mobile (Pixel 7 — Chromium, поэтому нужен только один браузер).
 */
const baseURL = (process.env.E2E_BASE_URL ?? '').replace(/\/$/, '');
if (!baseURL) throw new Error('E2E_BASE_URL is required (preview/staging URL)');

export default defineConfig({
  testDir: './tests',
  outputDir: './test-results',
  timeout: 90_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  forbidOnly: !!process.env.CI,
  reporter: [
    ['list'],
    ['html', { outputFolder: 'playwright-report', open: 'never' }],
    ['junit', { outputFile: 'test-results/junit.xml' }],
  ],
  use: {
    baseURL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
    locale: 'en-US',
    ignoreHTTPSErrors: false,
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'mobile', use: { ...devices['Pixel 7'] } },
  ],
});
