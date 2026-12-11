import { test, expect, en, expectNoRawKeys } from '../support/fixtures';
import { api } from '../support/api';

// Не-админ (игрок seed через login-as) не получает доступ в админку ни в UI, ни в API.
test.describe('E2E-13 не-админ: /admin и admin-API → 403', () => {
  test('UI /admin* показывает «нет доступа», admin-API отвечает 403 FORBIDDEN', async ({
    seeded,
    playerPage,
  }) => {
    const page = await playerPage(seeded.ids.users.p1);

    for (const path of ['/admin', '/admin/tournaments', '/admin/payouts']) {
      await page.goto(path);
      await expect(page.getByTestId('admin-forbidden'), path).toBeVisible();
      await expect(page.getByText(en.admin.gate.forbiddenTitle)).toBeVisible();
      await expectNoRawKeys(page, `${path} (non-admin)`);
    }

    // Те же куки, что у браузера, — прямые запросы к admin-API.
    const cookies = await page.context().cookies();
    const cookie = cookies.map((c) => `${c.name}=${c.value}`).join('; ');
    for (const path of [
      '/api/admin/tournaments',
      '/api/admin/matches',
      '/api/admin/users',
      '/api/admin/payouts',
      '/api/admin/tracking-links',
      '/api/admin/audit',
    ]) {
      const r = await api('GET', path, undefined, cookie);
      expect(r.status, `${path} -> ${r.status} ${r.text.slice(0, 200)}`).toBe(403);
      expect(r.body.error?.code, path).toBe('FORBIDDEN');
    }
    // Мутация тоже закрыта.
    const w = await api(
      'POST',
      '/api/admin/tracking-links',
      { campaign: 'x', code: 'E2EX1' },
      cookie,
    );
    expect(w.status, 'POST tracking-links').toBe(403);
  });
});
