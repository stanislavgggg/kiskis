import { test, expect, en } from '../support/fixtures';

test.describe('Sign out', () => {
  test('из шапки игрока: меню аватара, Esc закрывает, выход → /api/me 401, «Sign in»', async ({
    playerPage,
    seeded,
  }) => {
    const page = await playerPage(seeded.ids.users.p1);
    await page.goto('/tournaments');
    const avatar = page.getByTestId('header-avatar');
    await avatar.click();
    const menu = page.getByTestId('user-menu');
    await expect(menu).toBeVisible();
    const box = await menu.boundingBox();
    const vw = page.viewportSize()!.width;
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(vw);
    await expect(menu.getByRole('menuitem', { name: en.nav.profile })).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    await avatar.click();
    await page.mouse.click(5, 200);
    await expect(menu).toBeHidden();

    await avatar.click();
    await page.getByTestId('menu-sign-out').click();
    await expect(page.getByTestId('header-signin')).toBeVisible();
    await expect(page.getByTestId('header-signin')).toHaveText(en.nav.signIn);
    expect((await page.context().request.get('/api/me')).status()).toBe(401);
  });

  test('из /admin: видимая кнопка Sign out → /api/me 401', async ({ admin }) => {
    await admin.goto('/admin');
    const btn = admin.locator('[data-testid="admin-sign-out"]:visible');
    await expect(btn).toHaveText(en.common.signOut);
    await btn.click();
    await expect(admin).toHaveURL(/\/$/);
    await expect(admin.getByTestId('header-signin')).toBeVisible();
    expect((await admin.context().request.get('/api/me')).status()).toBe(401);
  });
});
