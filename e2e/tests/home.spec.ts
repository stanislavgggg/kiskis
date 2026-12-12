import type { Page, Route } from '@playwright/test';
import { test, expect, en, expectNoRawKeys } from '../support/fixtures';

// Главная `/` (GGG-93): публичные сценарии без `seeded` и секретов — ответы API подменяются.
// Next.js route announcer тоже имеет role=alert — исключаем его из проверок ошибок.
const appAlert = (page: Page) => page.locator('[role="alert"]:not(#__next-route-announcer__)');
const json = (r: Route, status: number, body: unknown) => r.fulfill({ status, json: body });
const list = (items: unknown[]) => (r: Route) =>
  r.request().method() === 'GET' ? json(r, 200, { items, nextCursor: null }) : r.continue();

const item = (over: Record<string, unknown>) => ({
  id: 'ckhome000000000000000001',
  slug: 'home-open',
  name: 'Home Open',
  sport: 'FOOTBALL',
  asset: 'USDT',
  prizePool: '1000.00',
  status: 'OPEN',
  startAt: '2027-03-11T12:00:00.000Z',
  endAt: '2027-03-20T12:00:00.000Z',
  aliveCount: 12,
  totalCount: 12,
  currentRound: {
    id: 'ckround00000000000000001',
    index: 1,
    lockAt: '2999-01-01T00:00:00.000Z',
    status: 'PENDING',
  },
  ...over,
});

async function noHorizontalScroll(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

test.describe('Главная / (аноним)', () => {
  test('hero, шаги, без сырых ключей и горизонтального скролла', async ({ page }) => {
    await page.route('**/api/tournaments', list([]));
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Pick. Survive. Win');
    await expect(page.getByTestId('landing-cta-tournaments')).toContainText(
      en.landing.ctaTournaments,
    );
    await expect(page.getByTestId('how-it-works')).toBeVisible();
    await expect(page.getByTestId('landing-empty')).toBeVisible();
    await expectNoRawKeys(page, '/ (empty)');
    await noHorizontalScroll(page);
  });

  test('гость без сессии (401): нейтральная строка, не ошибка', async ({ page }) => {
    await page.route('**/api/tournaments', (r) =>
      r.request().method() === 'GET'
        ? json(r, 401, { error: { code: 'UNAUTHENTICATED', message: 'no session' } })
        : r.continue(),
    );
    await page.goto('/');
    await expect(page.getByTestId('landing-guest')).toBeVisible();
    await expect(appAlert(page)).toHaveCount(0);
    await expect(page.getByTestId('landing-guest').getByText(en.landing.seeAll)).toHaveCount(0);
    await expectNoRawKeys(page, '/ (guest 401)');
  });

  test('строки турниров: RUNNING первым, LIVE только у него, призовой пул USDT', async ({
    page,
  }) => {
    await page.route(
      '**/api/tournaments',
      list([
        item({}),
        item({ id: 'ckhome000000000000000002', name: 'Home Live', status: 'RUNNING' }),
      ]),
    );
    await page.goto('/');
    const rows = page.getByTestId('tournament-card');
    await expect(rows).toHaveCount(2);
    await expect(rows.first().getByTestId('tournament-name')).toHaveText('Home Live');
    await expect(rows.first().getByTestId('live-badge')).toBeVisible();
    await expect(rows.nth(1).getByTestId('live-badge')).toHaveCount(0);
    await expect(rows.first().getByTestId('tournament-prize')).toContainText('1000.00 USDT');
    await expectNoRawKeys(page, '/ (rows)');
    await noHorizontalScroll(page);
  });

  test('сбой API: ErrorState с повтором, hero цел', async ({ page }) => {
    await page.route('**/api/tournaments', (r) =>
      r.request().method() === 'GET'
        ? json(r, 500, { error: { code: 'INTERNAL_ERROR', message: 'boom' } })
        : r.continue(),
    );
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(appAlert(page)).toBeVisible();
    await expect(page.getByRole('button', { name: en.common.retry })).toBeVisible();
  });
});
