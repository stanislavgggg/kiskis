import { test, expect, en, expectNoRawKeys } from '../support/fixtures';

test.describe('E2E-03 тексты (en), пустые и ошибочные состояния, сеть', () => {
  test('экраны игрока: нет сырых ключей и переключателя языка', async ({ seeded, playerPage }) => {
    const { users: U, tournaments: T } = seeded.ids;
    const page = await playerPage(U.p1);
    const paths = [
      '/tournaments',
      `/tournaments/${T.tRunning}`,
      `/tournaments/${T.tFinished}`,
      `/leaderboard?t=${T.tRunning}`,
      '/profile',
      '/rules',
    ];
    for (const p of paths) {
      await page.goto(p);
      await expect(page.locator('main, body').first()).toBeVisible();
      await page.waitForLoadState('networkidle');
      await expectNoRawKeys(page, p);
    }
    await expect(page.getByRole('button', { name: /language|язык|lang/i })).toHaveCount(0);
    await expect(
      page.locator('select[name*=lang i], [data-testid*=locale i], [data-testid*=language i]'),
    ).toHaveCount(0);
  });

  test('анонимный вход: страница входа и экран «войдите»', async ({ browser, seeded }, info) => {
    void seeded;
    const ctx = await browser.newContext(info.project.use);
    const page = await ctx.newPage();
    await page.goto('/signin');
    await expectNoRawKeys(page, '/signin');
    await page.goto('/profile');
    await expect(page.getByTestId('profile-sign-in')).toBeVisible();
    await expectNoRawKeys(page, '/profile (anon)');
    await ctx.close();
  });

  test('пустое состояние: список турниров', async ({ seeded, playerPage }) => {
    const page = await playerPage(seeded.ids.users.p1);
    await page.route('**/api/tournaments?*', (r) =>
      r.fulfill({ json: { items: [], nextCursor: null } }),
    );
    await page.route('**/api/tournaments', (r) =>
      r.request().method() === 'GET'
        ? r.fulfill({ json: { items: [], nextCursor: null } })
        : r.continue(),
    );
    await page.goto('/tournaments');
    await expect(page.getByText(en.tournaments.emptyTitle)).toBeVisible();
    await expect(page.getByText(en.tournaments.emptyBody)).toBeVisible();
    await expectNoRawKeys(page, 'empty tournaments');
  });

  test('пустое состояние админки: выплаты со статусом PAID', async ({ admin, seeded }) => {
    void seeded;
    await admin.goto('/admin/payouts');
    await admin.getByTestId('payouts-filter-status').selectOption('PAID');
    await expect(admin.getByText(en.admin.payouts.emptyTitle)).toBeVisible();
    await expectNoRawKeys(admin, 'empty payouts');
  });

  test('ошибка API → понятное сообщение с повтором', async ({ seeded, playerPage }) => {
    const page = await playerPage(seeded.ids.users.p1);
    await page.route('**/api/tournaments', (r) =>
      r.request().method() === 'GET'
        ? r.fulfill({ status: 500, json: { error: { code: 'INTERNAL_ERROR', message: 'boom' } } })
        : r.continue(),
    );
    await page.goto('/tournaments');
    await expect(page.getByRole('alert').first()).toBeVisible();
    await expect(page.getByText(en.tournaments.loadErrorTitle)).toBeVisible();
    await expect(page.getByText(en.errors.codes.INTERNAL_ERROR)).toBeVisible();
    await expect(page.getByRole('button', { name: en.common.retry })).toBeVisible();
    await expectNoRawKeys(page, 'api error');
  });

  test('потеря сети: баннер офлайна и сообщение о недоступности сервера', async ({
    seeded,
    playerPage,
  }) => {
    const page = await playerPage(seeded.ids.users.p1);
    await page.goto('/tournaments');
    await expect(page.getByTestId('tournament-card').first()).toBeVisible();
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

  test('сохранение прогноза при ошибке сети: понятная ошибка, форма остаётся', async ({
    seeded,
    playerPage,
  }) => {
    const page = await playerPage(seeded.ids.users.p1);
    await page.goto(`/tournaments/${seeded.ids.tournaments.tRunning}`);
    await page
      .getByTestId('match-card')
      .first()
      .locator('label', { hasText: en.predict.home })
      .click();
    await page.route('**/api/rounds/*/predictions', (r) => r.abort('failed'));
    await page.getByTestId('save-picks').click();
    await expect(page.getByTestId('predict-error')).toHaveText(en.errors.network);
    await expect(page.getByTestId('save-picks')).toBeEnabled();
  });
});
