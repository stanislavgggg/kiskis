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

  test('пустое состояние админки: выплаты со статусом PAID', async ({ admin, seeded }) => {
    void seeded;
    await admin.goto('/admin/payouts');
    await admin.getByTestId('payouts-filter-status').selectOption('PAID');
    await expect(admin.getByText(en.admin.payouts.emptyTitle)).toBeVisible();
    await expectNoRawKeys(admin, 'empty payouts');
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
