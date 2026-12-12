import path from 'node:path';
import { test, expect } from '../support/fixtures';

// GGG-88: скриншоты редизайна (Olympiq) для отчёта; публичные экраны, без секретов.
// Пишем в e2e/test-results/shots/<project>-<name>.png (попадают в артефакт Actions).
const shot = (project: string, name: string) =>
  path.resolve(__dirname, '../test-results/shots', `${project}-${name}.png`);

test.describe('GGG-88 скриншоты (аноним)', () => {
  for (const [name, route] of [
    ['home', '/'],
    ['leaderboard', '/leaderboard'],
    ['tournaments', '/tournaments'],
    ['profile-signed-out', '/profile'],
  ] as const) {
    test(`скриншот ${name}`, async ({ page }, info) => {
      await page.goto(route);
      await page.waitForLoadState('domcontentloaded');
      await page.waitForTimeout(1000);
      await page.screenshot({ path: shot(info.project.name, name), fullPage: true });
    });
  }

  test('скриншот модалки входа', async ({ page }, info) => {
    await page.goto('/signin');
    await page
      .getByRole('dialog')
      .waitFor({ state: 'visible', timeout: 10_000 })
      .catch(() => {});
    await page.screenshot({ path: shot(info.project.name, 'signin-modal') });
  });
});

// GGG-143: профиль после входа (Overview/Wallet) и админка (все разделы, без горизонтального overflow).
test.describe('GGG-143 скриншоты (вход)', () => {
  test('профиль: Overview и Wallet', async ({ seeded, playerPage }, info) => {
    const page = await playerPage(seeded.ids.users.p7);
    await page.goto('/profile');
    await page.getByTestId('tab-overview').click();
    await page.waitForTimeout(800);
    await page.screenshot({ path: shot(info.project.name, 'profile-overview'), fullPage: true });
    await page.getByTestId('tab-wallet').click();
    await page.waitForTimeout(800);
    await page.screenshot({ path: shot(info.project.name, 'profile-wallet'), fullPage: true });
  });

  for (const section of ['', 'tournaments', 'matches', 'payouts', 'users', 'tracking', 'audit']) {
    test(`админка /${section || 'dashboard'}: скриншот и нет overflow`, async ({ admin }, info) => {
      await admin.goto(`/admin${section ? `/${section}` : ''}`);
      await admin.waitForLoadState('domcontentloaded');
      await admin.waitForTimeout(1200);
      await admin.screenshot({
        path: shot(info.project.name, `admin-${section || 'dashboard'}`),
        fullPage: true,
      });
      const o = await admin.evaluate(() => ({
        sw: document.documentElement.scrollWidth,
        cw: document.documentElement.clientWidth,
      }));
      expect(o.sw, `горизонтальный overflow на /admin/${section}`).toBeLessThanOrEqual(o.cw);
    });
  }
});
