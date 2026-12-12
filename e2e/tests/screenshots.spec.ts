import { test, expect } from '../support/fixtures';

// GGG-88: скриншоты редизайна (Olympiq) для отчёта; публичные экраны, без секретов.
// Пишем в e2e/test-results/shots/<project>-<name>.png (попадают в артефакт Actions).
const shot = (project: string, name: string) => `e2e/test-results/shots/${project}-${name}.png`;

test.describe('GGG-88 скриншоты (аноним)', () => {
  for (const [name, path] of [
    ['home', '/'],
    ['leaderboard', '/leaderboard'],
    ['tournaments', '/tournaments'],
    ['profile-signed-out', '/profile'],
  ] as const) {
    test(`скриншот ${name}`, async ({ page }, info) => {
      await page.goto(path);
      await page.waitForLoadState('networkidle');
      await page.screenshot({ path: shot(info.project.name, name), fullPage: true });
    });
  }

  test('скриншот модалки входа', async ({ page }, info) => {
    await page.goto('/signin');
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.screenshot({ path: shot(info.project.name, 'signin-modal') });
  });
});
