import path from 'node:path';
import { test } from '../support/fixtures';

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
