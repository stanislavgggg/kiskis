import { test, expect } from '../support/fixtures';

// GGG-110: вход с /admin возвращает в админку; ссылка Admin видна только ADMIN.
test.describe('GGG-110 callbackUrl админки и ссылка Admin', () => {
  test('гость на /admin: Sign in несёт callbackUrl=/admin', async ({ page }) => {
    await page.goto('/admin');
    const link = page.getByTestId('admin-forbidden').getByRole('link');
    await expect(link).toHaveAttribute('href', '/signin?callbackUrl=%2Fadmin');
    await link.click();
    await expect(page).toHaveURL(/\/signin\?callbackUrl=%2Fadmin/);
  });

  test('админ видит ссылку Admin в шапке игрока, игрок — нет', async ({
    admin,
    playerPage,
    seeded,
  }) => {
    await admin.goto('/tournaments');
    await expect(admin.getByTestId('header-admin')).toHaveAttribute('href', '/admin');
    const p = await playerPage(seeded.ids.users.p1);
    await p.goto('/tournaments');
    await expect(p.getByTestId('header-avatar')).toBeVisible();
    await expect(p.getByTestId('header-admin')).toHaveCount(0);
  });
});
