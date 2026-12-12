import { test, expect } from '../support/fixtures';

// GGG-145: с любой внутренней страницы логотип шапки/футера ведёт на главную.
for (const path of ['/tournaments', '/leaderboard', '/rules', '/profile']) {
  test(`логотип → главная со страницы ${path}`, async ({ page }) => {
    await page.goto(path);
    await page.getByTestId('header-logo').click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByTestId('landing')).toBeVisible();
  });
}

test('логотип футера → главная', async ({ page }) => {
  await page.goto('/rules');
  await page.getByTestId('footer-logo').click();
  await expect(page.getByTestId('landing')).toBeVisible();
});
