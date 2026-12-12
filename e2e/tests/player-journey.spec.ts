import { test, expect, NO_TG, NO_TG_REASON, BLOCKED_BY_ENV, en } from '../support/fixtures';
import {
  addMatchToRound,
  api,
  createLink,
  finish,
  H,
  ok,
  settle,
  shift,
  tournament,
  trackingLink,
  waitFor,
  loginAsCookie,
} from '../support/api';

const pickInCard = async (
  page: import('@playwright/test').Page,
  card: number,
  label: 'Home' | 'Draw' | 'Away',
) => {
  await page.getByTestId('match-card').nth(card).locator('label', { hasText: label }).click();
};

test.describe('E2E-01 новый игрок по трекинг-ссылке', { annotation: BLOCKED_BY_ENV }, () => {
  test.skip(NO_TG, NO_TG_REASON);
  test('клик → регистрация → вступление → прогноз; clicks/registrations растут на 1', async ({
    page,
    seeded,
    registerNew,
  }) => {
    const link = await createLink('E2E-01');
    const before = await trackingLink(link.code);
    await page.goto(`/r/${link.code}`);
    await registerNew(page);
    await page.goto(`/tournaments/${seeded.ids.tournaments.tOpen}`);
    await page.getByTestId('join-button').click();
    await expect(page.getByTestId('entry-status')).toHaveAttribute('data-status', 'ALIVE');
    await pickInCard(page, 0, 'Home');
    await page.getByTestId('save-picks').click();
    await expect(page.getByTestId('predict-accepted')).toBeVisible();
    const after = await trackingLink(link.code);
    expect(after.clicks).toBe(before.clicks + 1);
    expect(after.registrations).toBe(before.registrations + 1);
  });
});

test.describe('E2E-02 симуляция: прошёл раунд, затем выбыл', () => {
  test('R1 пройден → прогноз R2 неверен → экран выбывания и лидерборд', async ({
    seeded,
    playerPage,
  }) => {
    const { users: U, tournaments: T, rounds: R, matches: M } = seeded.ids;
    const page = await playerPage(U.p1);
    await page.goto(`/tournaments/${T.tRunning}`);
    // Раунд 1 уже пройден (seed): итоги видны, игрок «в игре», открыт раунд 2.
    await expect(page.getByTestId('entry-status')).toHaveAttribute('data-status', 'ALIVE');
    await expect(page.getByTestId('round-results')).toBeVisible();
    await expect(page.getByTestId('current-round')).toBeVisible();
    // p1 ставит на хозяев в обоих матчах R2; p2 (API) — на хозяев и гостей.
    await pickInCard(page, 0, 'Home');
    await pickInCard(page, 1, 'Home');
    await page.getByTestId('save-picks').click();
    await expect(page.getByTestId('predict-accepted')).toBeVisible();
    const p2 = await loginAsCookie(U.p2);
    ok(
      await api(
        'PUT',
        `/api/rounds/${R.tRunR2}/predictions`,
        {
          predictions: [
            { matchId: M.r2m1, pick: 'HOME' },
            { matchId: M.r2m2, pick: 'AWAY' },
          ],
        },
        p2,
      ),
      'p2 predictions',
    );
    // Время за lockAt, исходы: r2m1 — HOME (p1 прав), r2m2 — AWAY (p1 неправ, p2 прав).
    await shift(2 * 3600 + 60);
    await waitFor(
      async () =>
        ((await tournament(T.tRunning)).rounds as { id: string; status: string }[]).find(
          (r) => r.id === R.tRunR2,
        )?.status === 'LOCKED',
      'R2 LOCKED',
    );
    await finish(M.r2m1, 'HOME', [1, 0]);
    await finish(M.r2m2, 'AWAY', [0, 1]);
    await settle(R.tRunR2);
    await page.reload();
    await expect(page.getByTestId('entry-status')).toHaveAttribute('data-status', 'ELIMINATED');
    await expect(page.getByTestId('entry-status')).toContainText('round 2');
    await page
      .getByTestId('entry-status')
      .getByRole('link', { name: en.common.seeLeaderboard })
      .click();
    const rows = page.getByTestId('leaderboard-row');
    await expect(rows.first()).toBeVisible();
    await expect(page.locator('[data-testid=leaderboard-row][data-status=ELIMINATED]')).toHaveCount(
      1,
    );
    await expect(page.locator('[data-testid=leaderboard-row][data-status=WINNER]')).toHaveCount(1);
  });
});

test.describe('E2E-05 квалификация', { annotation: BLOCKED_BY_ENV }, () => {
  test.skip(NO_TG, NO_TG_REASON);
  test('qualifiedAt — только на 2-м прогнозе; смена прогноза не квалифицирует', async ({
    page,
    seeded,
    registerNew,
  }) => {
    const { tournaments: T, rounds: R } = seeded.ids;
    const link = await createLink('E2E-05');
    await addMatchToRound(
      T.tOpen,
      R.tOpenR1,
      { home: 'Qual A', away: 'Qual B' },
      new Date(Date.parse(seeded.now) + 30 * H),
    );
    await page.goto(`/r/${link.code}`);
    await registerNew(page);
    const me = async () => (await page.context().request.get('/api/me')).json();
    await page.goto(`/tournaments/${T.tOpen}`);
    await page.getByTestId('join-button').click();
    await expect(page.getByTestId('match-card')).toHaveCount(2);
    await pickInCard(page, 0, 'Home');
    await page.getByTestId('save-picks').click();
    await expect(page.getByTestId('predict-accepted')).toBeVisible();
    expect((await me()).qualifiedAt).toBeNull();
    // Смена уже сделанного прогноза — по-прежнему 1 запись.
    await pickInCard(page, 0, 'Away');
    await page.getByTestId('save-picks').click();
    await expect(page.getByTestId('pick-saved')).toBeVisible();
    expect((await me()).qualifiedAt).toBeNull();
    expect((await trackingLink(link.code)).qualifiedCount).toBe(0);
    // Второй матч → вторая запись Prediction → квалификация.
    await pickInCard(page, 1, 'Draw');
    await page.getByTestId('save-picks').click();
    await expect(page.getByTestId('pick-saved')).toHaveCount(2);
    await waitFor(async () => (await me()).qualifiedAt, 'qualifiedAt');
    expect((await trackingLink(link.code)).qualifiedCount).toBe(1);
  });
});

test.describe('E2E-06 сквозной путь трекинг-ссылки', { annotation: BLOCKED_BY_ENV }, () => {
  test.skip(NO_TG, NO_TG_REASON);
  test('повторный клик не удваивает clicks; регистрация и 2 прогноза → qualifiedCount +1', async ({
    page,
    seeded,
    registerNew,
  }) => {
    const { tournaments: T, rounds: R } = seeded.ids;
    const link = await createLink('E2E-06');
    const m2 = await addMatchToRound(
      T.tOpen,
      R.tOpenR1,
      { home: 'Trk A', away: 'Trk B' },
      new Date(Date.parse(seeded.now) + 30 * H),
    );
    await page.goto(`/r/${link.code}`);
    await page.goto(`/r/${link.code}`); // то же устройство (cookie посетителя)
    expect((await trackingLink(link.code)).clicks).toBe(1);
    await registerNew(page);
    const t = await tournament(T.tOpen);
    const m1 = (t.rounds as { id: string; matches: { id: string }[] }[])
      .find((r) => r.id === R.tOpenR1)!
      .matches.find((m) => m.id !== m2)!.id;
    const req = page.context().request;
    ok(await wrap(await req.post(`/api/tournaments/${T.tOpen}/join`)), 'join');
    ok(
      await wrap(
        await req.put(`/api/rounds/${R.tOpenR1}/predictions`, {
          data: {
            predictions: [
              { matchId: m1, pick: 'HOME' },
              { matchId: m2, pick: 'AWAY' },
            ],
          },
        }),
      ),
      'predict x2',
    );
    const l = await waitFor(async () => {
      const x = await trackingLink(link.code);
      return x.qualifiedCount === 1 ? x : null;
    }, 'qualifiedCount');
    expect(l.clicks).toBe(1);
    expect(l.registrations).toBe(1);
  });
});

async function wrap(r: import('@playwright/test').APIResponse) {
  const text = await r.text();
  let body = {};
  try {
    body = JSON.parse(text);
  } catch {
    /* */
  }
  return { status: r.status(), body, text, headers: new Headers() } as Parameters<typeof ok>[0];
}

test.describe('E2E-10 экран турнира и Profile', () => {
  test('aliveCount, раунд, таймер; Profile; смена ника видна в лидерборде; чужой email не виден', async ({
    seeded,
    playerPage,
  }) => {
    const { users: U, tournaments: T } = seeded.ids;
    const page = await playerPage(U.p2);
    await page.goto('/tournaments');
    const card = page.getByTestId('tournament-card').filter({ has: page.getByRole('timer') });
    await expect(card.first()).toBeVisible();
    await page.goto(`/tournaments/${T.tRunning}`);
    await expect(page.getByTestId('tournament-alive')).toContainText('2');
    await expect(page.getByTestId('current-round')).toContainText('Round 2');
    await expect(page.getByTestId('current-round').getByRole('timer')).toBeVisible();

    await page.goto('/profile');
    await expect(page.getByTestId('profile-page')).toBeVisible();
    await expect(page.getByTestId('public-name')).toContainText('Player-');
    await expect(page.getByTestId('stat-played')).toBeVisible();
    await page.getByTestId('tab-picks').click();
    await expect(page.getByTestId('entries-section')).toContainText(en.status.alive);
    await page.getByTestId('edit-profile').click();
    const nick = 'E2E_Nick' + Math.floor(Math.random() * 1000);
    await page.getByTestId('display-name-input').fill(nick);
    await page.getByTestId('profile-save').click();
    await expect(page.getByText(en.profile.profileSaved).first()).toBeVisible();
    await page.goto(`/leaderboard?t=${T.tRunning}`);
    await expect(page.getByTestId('leaderboard-name').filter({ hasText: nick })).toBeVisible();
    expect(await page.locator('body').innerText()).not.toMatch(/@/);
  });

  test('Profile победителя: кошелёк, статус и сумма выплаты (USDT)', async ({
    seeded,
    playerPage,
  }) => {
    const page = await playerPage(seeded.ids.users.p7);
    await page.goto('/profile');
    await page.getByTestId('tab-wallet').click();
    await expect(page.getByTestId('payout-card').first()).toContainText('50.00 USDT');
    await expect(page.getByTestId('payout-card').first()).toContainText(
      en.profile.payoutStatus.PENDING,
    );
  });
});

test.describe('E2E-11 баскетбол: нет выбора X', () => {
  test('tOpenBasket: только 1 и 2, прогноз сохраняется', async ({ seeded, playerPage }) => {
    const page = await playerPage(seeded.ids.users.p5);
    await page.goto(`/tournaments/${seeded.ids.tournaments.tOpenBasket}`);
    await page.getByTestId('join-button').click();
    const card = page.getByTestId('match-card').first();
    await expect(card.locator('input[type=radio]')).toHaveCount(2);
    await expect(card.locator('label', { hasText: en.predict.draw })).toHaveCount(0);
    await card.locator('label', { hasText: en.predict.home }).click();
    await page.getByTestId('save-picks').click();
    await expect(page.getByTestId('predict-accepted')).toBeVisible();
    await page.reload();
    await expect(page.getByTestId('pick-saved')).toBeVisible();
  });
});

test.describe('E2E-12 таймер до lockAt по времени симулятора', () => {
  test('2:00:00 → 0:30:00 → приём закрыт; не зависит от часов браузера', async ({
    seeded,
    playerPage,
  }) => {
    const { users: U, tournaments: T } = seeded.ids;
    const page = await playerPage(U.p1);
    await page.clock.install({ time: new Date('2031-06-01T00:00:00Z') });
    const seconds = async () => {
      const txt = (await page.getByTestId('current-round').getByRole('timer').innerText()).trim();
      const [h, m, s] = txt.split(':').map(Number);
      return h * 3600 + m * 60 + s;
    };
    await page.goto(`/tournaments/${T.tRunning}`);
    await expect(page.getByTestId('current-round').getByRole('timer')).toHaveAttribute(
      'data-state',
      'open',
    );
    expect(Math.abs((await seconds()) - 7200)).toBeLessThanOrEqual(60);
    const t1 = await seconds();
    await page.clock.runFor(3000);
    expect(await seconds()).toBeLessThan(t1);

    await shift(5400);
    await page.reload();
    await expect(page.getByTestId('current-round').getByRole('timer')).toHaveAttribute(
      'data-state',
      'open',
    );
    expect(Math.abs((await seconds()) - 1800)).toBeLessThanOrEqual(60);

    await shift(1801);
    await page.reload();
    await expect(page.getByTestId('current-round').getByRole('timer')).toHaveAttribute(
      'data-state',
      'locked',
    );
    await expect(page.getByTestId('prediction-form')).toHaveAttribute('data-locked', 'true');
    await expect(page.getByTestId('save-picks')).toHaveCount(0);
  });
});
