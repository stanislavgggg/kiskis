/* eslint-disable no-empty-pattern -- Playwright fixtures требуют деструктуризацию первого аргумента */
import { test as base, expect, type BrowserContext, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  BASE_URL,
  TG_TOKEN,
  adminCookie,
  cookieParts,
  loginAsCookie,
  seed,
  telegramFields,
  type Seed,
} from './api';

/** Тексты из apps/web/messages/en.json (источник ожиданий вместо хардкода). */
export const en = JSON.parse(
  readFileSync(resolve(__dirname, '../../apps/web/messages/en.json'), 'utf8'),
);

export async function setSession(context: BrowserContext, pair: string): Promise<void> {
  const { name, value } = cookieParts(pair);
  await context.addCookies([{ name, value, url: BASE_URL }]);
}

interface Fixtures {
  /** Свежий seed (Clock = 2027-03-10T12:00:00Z), выполняется перед каждым тестом. */
  seeded: Seed;
  /** Страница с сессией админа. */
  admin: Page;
  /** Страница игрока seed (`login-as`) в отдельном контексте. */
  playerPage: (userId: string) => Promise<Page>;
  /** Новый игрок: регистрация через Telegram Login (с трекинг-cookie из контекста). */
  registerNew: (page: Page) => Promise<string>;
}

export const test = base.extend<Fixtures>({
  seeded: async ({}, use) => {
    await use(await seed());
  },
  admin: async ({ browser, seeded }, use, info) => {
    void seeded;
    const context = await browser.newContext(info.project.use);
    await setSession(context, adminCookie());
    const page = await context.newPage();
    await use(page);
    await context.close();
  },
  playerPage: async ({ browser, seeded }, use, info) => {
    void seeded;
    const contexts: BrowserContext[] = [];
    await use(async (userId: string) => {
      const context = await browser.newContext(info.project.use);
      contexts.push(context);
      await setSession(context, await loginAsCookie(userId));
      return context.newPage();
    });
    for (const c of contexts) await c.close();
  },
  registerNew: async ({}, use) => {
    await use(async (page: Page) => {
      expect(TG_TOKEN, 'E2E_TELEGRAM_BOT_TOKEN').toBeTruthy();
      const req = page.context().request;
      const csrf = (await (await req.get('/api/auth/csrf')).json()).csrfToken as string;
      const fields = await telegramFields();
      const r = await req.post('/api/auth/callback/telegram', {
        form: { csrfToken: csrf, callbackUrl: BASE_URL, json: 'true', ...fields },
        maxRedirects: 0,
      });
      expect([200, 302], `telegram sign-in -> ${r.status()}`).toContain(r.status());
      const me = await (await req.get('/api/me')).json();
      expect(me.id, 'registered user').toBeTruthy();
      return me.id as string;
    });
  },
});

export { expect };

/** Условие пропуска сценариев с новой регистрацией. */
export const NO_TG = !TG_TOKEN;
export const NO_TG_REASON =
  'E2E_TELEGRAM_BOT_TOKEN не задан: регистрация нового игрока возможна только через Telegram Login (email требует SMTP)';

/**
 * Сценарии с новой регистрацией без E2E_TELEGRAM_BOT_TOKEN НЕ скипаются молча: `test.skip` + аннотация
 * `blocked-by-env` (видна в HTML-отчёте и junit), а CI печатает ::warning:: (см. e2e.yml).
 * Аннотация вешается только когда токена нет — зелёный прогон с токеном её не содержит.
 */
export const BLOCKED_BY_ENV: { type: string; description: string }[] = NO_TG
  ? [{ type: 'blocked-by-env', description: NO_TG_REASON }]
  : [];

/** Нет ли на экране сырых ключей next-intl (`namespace.key`). */
const RAW_KEY =
  /\b(?:common|nav|status|errors|predict|tournaments?|leaderboard|rules|profile|admin|auth|sport|legal)\.[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z0-9_]+)*\b/;
export async function expectNoRawKeys(page: Page, where: string): Promise<void> {
  const text = await page.locator('body').innerText();
  const m = RAW_KEY.exec(text);
  expect(m?.[0] ?? null, `raw i18n key on ${where}`).toBeNull();
  expect(text, `MISSING_MESSAGE on ${where}`).not.toMatch(/MISSING_MESSAGE/);
}
