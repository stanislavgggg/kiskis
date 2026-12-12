import { test, expect, en, expectNoRawKeys } from '../support/fixtures';

// Публичные сценарии E2E-03: без `seeded`, без админ-cookie и без секретов — проходят в любой среде.
test.describe('E2E-03 публичные состояния (аноним, без секретов)', () => {
  test('публичные экраны: нет сырых ключей и переключателя языка', async ({ page }) => {
    for (const p of ['/signin', '/tournaments', '/rules', '/leaderboard', '/profile']) {
      await page.goto(p);
      await page.waitForLoadState('networkidle');
      await expect(page.locator('body')).toBeVisible();
      await expectNoRawKeys(page, `${p} (anon)`);
    }
    await expect(page.getByRole('button', { name: /language|язык|lang/i })).toHaveCount(0);
  });

  for (const path of ['/leaderboard', '/tournaments']) {
    test(`${path}: гость видит один нейтральный CTA входа, без красной ошибки`, async ({
      page,
    }) => {
      await page.goto(path);
      const guest = page.getByTestId('guest-sign-in');
      await expect(guest).toBeVisible();
      await expect(guest.getByRole('link', { name: en.common.signIn })).toHaveAttribute(
        'href',
        new RegExp(`/signin\\?callbackUrl=${encodeURIComponent(path)}`),
      );
      await expect(page.getByTestId('api-error')).toHaveCount(0);
      await expect(page.getByTestId('leaderboard-guest-hint')).toHaveCount(0);
    });
  }

  test('анонимный вход: страница входа и экран «войдите»', async ({ page }) => {
    await page.goto('/signin');
    await expectNoRawKeys(page, '/signin');
    await page.goto('/profile');
    await expect(page.getByTestId('profile-sign-in')).toBeVisible();
    await expectNoRawKeys(page, '/profile (anon)');
  });

  test('вход: модалка, чекбокс 18+ обязателен, закрытие по Esc', async ({ page }) => {
    await page.goto('/signin?callbackUrl=/profile');
    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(page.getByTestId('signin-card')).toBeVisible();
    const google = page.getByTestId('google-signin');
    if (await google.count()) {
      await google.click();
      await expect(page.getByTestId('consent-error')).toBeVisible();
      await expect(page.getByTestId('consent-checkbox')).toBeFocused();
      await page.getByTestId('consent-checkbox').check();
      await expect(page.getByTestId('consent-error')).toHaveCount(0);
    }
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('signin-card')).toHaveCount(0);
  });

  test('перехваченная модалка закрывается при переходе по Terms & Rules', async ({ page }) => {
    await page.goto('/tournaments');
    await page.getByTestId('header-signin').click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.getByRole('link', { name: en.auth.consentLink }).click();
    await expect(page).toHaveURL(/\/rules$/);
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });

  test('пустое состояние: список турниров', async ({ page }) => {
    const empty = (r: import('@playwright/test').Route) =>
      r.request().method() === 'GET'
        ? r.fulfill({ json: { items: [], nextCursor: null } })
        : r.continue();
    await page.route('**/api/tournaments?*', empty);
    await page.route('**/api/tournaments', empty);
    await page.goto('/tournaments');
    await expect(page.getByText(en.tournaments.emptyTitle)).toBeVisible();
    await expect(page.getByText(en.tournaments.emptyBody)).toBeVisible();
    await expectNoRawKeys(page, 'empty tournaments');
  });

  test('ошибка API → понятное сообщение с повтором', async ({ page }) => {
    await page.route('**/api/tournaments', (r) =>
      r.request().method() === 'GET'
        ? r.fulfill({ status: 500, json: { error: { code: 'INTERNAL_ERROR', message: 'boom' } } })
        : r.continue(),
    );
    await page.goto('/tournaments');
    await expect(page.getByRole('alert').first()).toBeVisible();
    await expect(page.getByText(en.tournaments.loadErrorTitle)).toBeVisible();
    await expect(page.getByText(en.apiErrors.INTERNAL_ERROR)).toBeVisible();
    await expect(page.getByRole('button', { name: en.common.retry })).toBeVisible();
    await expectNoRawKeys(page, 'api error');
  });

  test('потеря сети: баннер офлайна и сообщение о недоступности сервера', async ({ page }) => {
    await page.goto('/tournaments');
    await page.waitForLoadState('networkidle');
    await page.context().setOffline(true);
    await expect(page.getByTestId('offline-banner')).toBeVisible();
    await page.context().setOffline(false);
    await expect(page.getByTestId('offline-banner')).toHaveCount(0);

    await page.route('**/api/tournaments', (r) =>
      r.request().method() === 'GET' ? r.abort('failed') : r.continue(),
    );
    await page.reload();
    await expect(page.getByText(en.errors.network)).toBeVisible();
    await expectNoRawKeys(page, 'network error');
  });
});
