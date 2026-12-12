import { test, expect, en, expectNoRawKeys } from '../support/fixtures';
import { H, WALLET, api, loginAsCookie, ok, tournament, waitFor, type Json } from '../support/api';

// 1×1 PNG
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);
const utcLocal = (d: Date) => d.toISOString().slice(0, 16);
const auditActions = async (entityId?: string): Promise<Json[]> =>
  ok(
    await api('GET', `/api/admin/audit?limit=200${entityId ? `&entityId=${entityId}` : ''}`),
    'audit',
  ).body.items as Json[];

test.describe('E2E-04 админ: турнир и матчи', () => {
  test('создать турнир и матч, отменить матч, выставить результат; игроки видят; audit', async ({
    admin,
    seeded,
    playerPage,
  }) => {
    const name = 'E2E Cup ' + Date.now();
    const league = 'E2E-L-' + Date.now();
    const now = Date.parse(seeded.now);
    await admin.goto('/admin/tournaments');
    await admin.getByTestId('tournament-new').click();
    await admin.getByTestId('tournament-name').fill(name);
    await admin.getByTestId('tournament-prize').fill('75');
    await admin.getByTestId('tournament-start').fill(utcLocal(new Date(now + 24 * H)));
    await admin.getByTestId('tournament-end').fill(utcLocal(new Date(now + 10 * 24 * H)));
    await admin.getByTestId('tournament-submit').click();
    const created = await waitFor(async () => {
      const items = ok(await api('GET', '/api/admin/tournaments?limit=200'), 'list').body
        .items as Json[];
      return items.find((t) => t.name === name);
    }, 'tournament created');

    // Два матча вручную.
    const mk = async (home: string) => {
      await admin.goto('/admin/matches');
      await admin.getByTestId('match-new').click();
      await admin.getByTestId('match-league').fill(league);
      await admin.getByTestId('match-home').fill(home);
      await admin.getByTestId('match-away').fill(home + ' Rivals');
      await admin.getByTestId('match-startsAt').fill(utcLocal(new Date(now + 30 * H)));
      await admin.getByTestId('match-submit').click();
      return waitFor(async () => {
        const items = ok(
          await api('GET', `/api/admin/matches?limit=200&league=${encodeURIComponent(league)}`),
          'm',
        ).body.items as Json[];
        return items.find((m) => m.home === home);
      }, `match ${home}`);
    };
    const mCancel = await mk('Cancel FC');
    const mResult = await mk('Result FC');

    await admin.goto('/admin/matches');
    await admin.getByTestId('matches-filter-league').fill(league);
    await admin.getByTestId(`match-cancel-${mCancel.id}`).click();
    await admin.getByTestId('match-cancel-confirm-confirm').click();
    await expect
      .poll(
        async () =>
          (
            ok(await api('GET', `/api/admin/matches?league=${encodeURIComponent(league)}`), 'm')
              .body.items as Json[]
          ).find((m) => m.id === mCancel.id)?.status,
      )
      .toBe('CANCELLED');

    await admin.getByTestId(`match-override-${mResult.id}`).click();
    await admin.getByTestId('override-status').selectOption('FINISHED');
    await admin.getByTestId('override-winner').selectOption('HOME');
    await admin.getByTestId('override-homeScore').fill('2');
    await admin.getByTestId('override-awayScore').fill('1');
    await admin.getByTestId('override-submit').click();
    await expect
      .poll(
        async () =>
          (
            ok(await api('GET', `/api/admin/matches?league=${encodeURIComponent(league)}`), 'm')
              .body.items as Json[]
          ).find((m) => m.id === mResult.id)?.status,
      )
      .toBe('FINISHED');

    // Видно игрокам: турнир → OPEN; игрок видит его в списке.
    ok(
      await api('POST', `/api/admin/tournaments/${created.id}/status`, { status: 'OPEN' }),
      'open',
    );
    const player = await playerPage(seeded.ids.users.p5);
    await player.goto('/tournaments');
    await expect(player.getByTestId('tournament-card').filter({ hasText: name })).toBeVisible();

    // Каждое действие — в журнале (кто и когда).
    const mine = [
      ...(await auditActions(created.id)),
      ...(await auditActions(mCancel.id)),
      ...(await auditActions(mResult.id)),
    ];
    const kinds = mine.map((a) => a.action);
    for (const k of [
      'TOURNAMENT_CREATE',
      'TOURNAMENT_STATUS',
      'MATCH_CREATE',
      'MATCH_CANCEL',
      'MATCH_OVERRIDE',
    ]) {
      expect(kinds, `audit ${k}`).toContain(k);
    }
    for (const a of mine) {
      expect(a.actor?.id, 'audit actor').toBeTruthy();
      expect(a.createdAt, 'audit createdAt').toBeTruthy();
    }
  });
});

test.describe('E2E-07 очередь выплат', () => {
  test('p8 указывает кошелёк → PENDING 50.00 USDT → админ PAID → повтор 409', async ({
    admin,
    seeded,
    playerPage,
  }) => {
    const { users: U, payouts } = seeded.ids;
    const player = await playerPage(U.p8);
    await player.goto('/profile');
    await player.getByTestId('tab-wallet').click();
    await expect(player.getByTestId('wallet-needed')).toBeVisible();
    await player.getByTestId('edit-profile').click();
    await player.getByTestId('wallet-input').fill(WALLET);
    await player.getByTestId('profile-save').click();
    await expect(player.getByText(en.profile.profileSaved).first()).toBeVisible();
    await player.reload();
    await player.getByTestId('tab-wallet').click();
    await expect(player.getByTestId('payout-card').first()).toContainText('50.00 USDT');

    await admin.goto('/admin/payouts');
    const row = admin.locator('[data-testid^=payout-row-]', { hasText: WALLET });
    await expect(row).toBeVisible();
    await expect(row).toContainText('50.00 USDT');
    await expect(admin.getByTestId(`payout-row-${payouts.p7}`)).toContainText('50.00 USDT');
    await row.getByRole('button', { name: en.admin.payouts.markPaid }).click();
    await admin.getByTestId('payout-confirm-confirm').click();
    await admin.getByTestId('payouts-filter-status').selectOption('PAID');
    const paid = admin.locator('[data-testid^=payout-row-]', { hasText: WALLET });
    await expect(paid).toContainText(en.status.paid);
    await expect(paid.getByRole('button')).toHaveCount(0);

    await player.reload();
    await player.getByTestId('tab-wallet').click();
    await expect(player.getByTestId('payout-card').first()).toContainText(
      en.profile.payoutStatus.PAID,
    );
    const id = (
      (await (
        await api('GET', '/api/admin/payouts?status=PAID&limit=200')
      ).body.items) as Json[]
    ).find((p) => p.walletAddress === WALLET)!.id;
    const again = await api('POST', `/api/admin/payouts/${id}/mark-paid`, {});
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('ALREADY_PAID');
  });
});

test.describe('E2E-08 ручной матч с логотипами в раунде', () => {
  test('админ создаёт матч с логотипами, добавляет в раунд; игрок видит команды с логотипами и прогнозирует', async ({
    admin,
    seeded,
    playerPage,
  }) => {
    const { tournaments: T, rounds: R, users: U } = seeded.ids;
    const league = 'E2E-LOGO-' + Date.now();
    await admin.goto('/admin/matches');
    await admin.getByTestId('match-new').click();
    await admin.getByTestId('match-league').fill(league);
    await admin.getByTestId('match-home').fill('Logo Home');
    await admin.getByTestId('match-away').fill('Logo Away');
    await admin
      .getByTestId('match-startsAt')
      .fill(utcLocal(new Date(Date.parse(seeded.now) + 30 * H)));
    for (const side of ['home', 'away']) {
      await admin
        .getByTestId(`match-${side}-logo-file`)
        .setInputFiles({ name: `${side}.png`, mimeType: 'image/png', buffer: PNG });
      await expect(admin.getByTestId(`match-${side}-logo-preview`)).toBeVisible();
    }
    await admin.getByTestId('match-submit').click();
    const m = await waitFor(async () => {
      const items = ok(
        await api('GET', `/api/admin/matches?league=${encodeURIComponent(league)}`),
        'm',
      ).body.items as Json[];
      return items.find((x) => x.home === 'Logo Home');
    }, 'logo match');
    expect(m.homeLogoUrl).toBeTruthy();
    expect(m.awayLogoUrl).toBeTruthy();

    const t = await tournament(T.tOpen);
    const ids = ((t.rounds as Json[]).find((r) => r.id === R.tOpenR1)!.matches as Json[]).map(
      (x) => x.id,
    );
    ok(
      await api('PUT', `/api/admin/rounds/${R.tOpenR1}/matches`, { matchIds: [...ids, m.id] }),
      'add to round',
    );

    const player = await playerPage(U.p5);
    await player.goto(`/tournaments/${T.tOpen}`);
    await player.getByTestId('join-button').click();
    const card = player.getByTestId('match-card').filter({ hasText: 'Logo Home' });
    await expect(card).toContainText('Logo Away');
    // Логотипы команд должны отображаться (img с URL загруженного файла).
    await expect(
      card.locator(`img[src*="${new URL(m.homeLogoUrl, 'http://x').pathname}"]`),
    ).toBeVisible();
    await expect(
      card.locator(`img[src*="${new URL(m.awayLogoUrl, 'http://x').pathname}"]`),
    ).toBeVisible();
    await card.locator('label', { hasText: en.predict.home }).click();
    await player.getByTestId('save-picks').click();
    await expect(player.getByTestId('predict-accepted')).toBeVisible();
  });
});

test.describe('E2E-09 пользователи: мультиакк-флаг и бан', () => {
  test('флаги у p3–p6, нет у p1; бан p3 → игрок видит переведённую ошибку', async ({
    admin,
    seeded,
    playerPage,
  }) => {
    const { users: U, tournaments: T } = seeded.ids;
    await admin.goto('/admin/users');
    for (const k of ['p3', 'p4', 'p5', 'p6'] as const) {
      await expect(admin.getByTestId(`user-multi-${U[k]}`)).toBeVisible();
    }
    await expect(admin.getByTestId(`user-multi-${U.p1}`)).toHaveCount(0);
    await admin.getByTestId(`user-ban-${U.p3}`).click();
    await admin.getByTestId('user-confirm-confirm').click();
    await expect(admin.getByTestId(`user-banned-${U.p3}`)).toBeVisible();

    const player = await playerPage(U.p3);
    await player.goto(`/tournaments/${T.tOpen}`);
    // Забаненный не может вступить: дожидаемся кнопки (экран загрузился), клик → join-error.
    const join = player.getByTestId('join-button');
    await expect(join).toBeVisible();
    await join.click();
    await expect(player.getByTestId('join-error')).toHaveText(en.apiErrors.USER_BANNED);
    // Прогноз забаненного не сохраняется (API; в UI форма недоступна без участия).
    const cookie = await loginAsCookie(U.p3);
    const tOpen = await tournament(T.tOpen, cookie);
    const round = (tOpen.rounds as Json[]).find((r) => r.id === seeded.ids.rounds.tOpenR1)!;
    const r = await api(
      'PUT',
      `/api/rounds/${round.id}/predictions`,
      { predictions: [{ matchId: (round.matches as Json[])[0].id, pick: 'HOME' }] },
      cookie,
    );
    expect(r.status).toBeGreaterThanOrEqual(400);
    const me = await tournament(T.tOpen, cookie);
    expect(me.id).toBe(T.tOpen);
  });
});

test.describe('Админка: 6 разделов', () => {
  test('Dashboard, Tournaments, Matches, Users, Payouts, Tracking links, Audit открываются без сырых ключей', async ({
    admin,
  }) => {
    const pages: [string, string][] = [
      ['/admin', en.admin.dashboard.title],
      ['/admin/tournaments', en.admin.tournaments.title],
      ['/admin/matches', en.admin.matches.title],
      ['/admin/users', en.admin.users.title],
      ['/admin/payouts', en.admin.payouts.title],
      ['/admin/tracking', en.admin.tracking.title],
      ['/admin/audit', en.admin.audit?.title ?? en.admin.nav.auditLog],
    ];
    for (const [path, title] of pages) {
      await admin.goto(path);
      await expect(admin.getByRole('heading', { name: title }).first()).toBeVisible();
      await expectNoRawKeys(admin, path);
    }
  });

  test('Tracking Links: создание, дубликат кода → ошибка, удаление', async ({ admin, seeded }) => {
    void seeded;
    const code = 'E2EUI' + Date.now().toString().slice(-6);
    await admin.goto('/admin/tracking');
    await admin.getByTestId('tracking-new').click();
    await admin.getByLabel(en.admin.tracking.campaign).fill('UI link');
    await admin.getByLabel(en.admin.tracking.code).fill(code);
    await admin.getByTestId('tracking-submit').click();
    await expect(admin.getByText(code).first()).toBeVisible();
    const dup = await api('POST', '/api/admin/tracking-links', { campaign: 'dup', code });
    expect(dup.status).toBe(409);
  });
  test('mobile: ни один раздел админки и шторка «New link» не шире экрана', async ({
    admin,
    seeded,
  }, testInfo) => {
    void seeded;
    test.skip(testInfo.project.name !== 'mobile', 'только mobile-проект');
    const overflow = async (label: string) => {
      // Ширина экрана фиксируется из конфига проекта: при isMobile Chromium уменьшает масштаб под широкий
      // документ и window.innerWidth растёт вместе с контентом, поэтому с ним проверка проходила бы всегда.
      const viewportWidth = admin.viewportSize()!.width;
      const r = await admin.evaluate((iw) => {
        // Элементы, реально выходящие за край страницы. Содержимое прокручиваемых контейнеров (ячейки таблицы)
        // не считаем, кроме абсолютных потомков без позиционированного предка внутри скролла — они утекают.
        const clips = (v: string) => v !== 'visible';
        const leaks = (e: HTMLElement): boolean => {
          const abs = getComputedStyle(e).position === 'absolute';
          for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) {
            const cs = getComputedStyle(p);
            if (clips(cs.overflowX)) return abs;
            if (cs.position !== 'static') return false;
          }
          return true;
        };
        const off = [...document.querySelectorAll<HTMLElement>('body *')]
          .filter((e) => e.getBoundingClientRect().right > iw + 1 && leaks(e))
          .slice(0, 8)
          .map(
            (e) =>
              `${e.tagName.toLowerCase()}.${String(e.className).slice(0, 80)}[testid=${e.dataset.testid ?? ''}] right=${Math.round(e.getBoundingClientRect().right)}`,
          );
        return { sw: document.documentElement.scrollWidth, iw, off };
      }, viewportWidth);
      expect(
        r.sw,
        `${label}: scrollWidth ${r.sw} > ${r.iw}; выходят за край: ${r.off.join(' | ')}`,
      ).toBeLessThanOrEqual(r.iw);
    };
    for (const path of [
      '/admin',
      '/admin/tournaments',
      '/admin/matches',
      '/admin/users',
      '/admin/payouts',
      '/admin/tracking',
      '/admin/audit',
    ]) {
      await admin.goto(path);
      await expect(admin.getByRole('heading', { level: 1 }).first()).toBeVisible();
      await overflow(path);
    }
    await admin.goto('/admin/tracking');
    await admin.getByTestId('tracking-new').click();
    const dlg = admin.getByRole('dialog');
    await expect(dlg).toBeVisible();
    const box = await dlg.boundingBox();
    const vw = admin.viewportSize()!.width;
    const geo = `dialog x=${Math.round(box!.x)} w=${Math.round(box!.width)} vw=${vw}`;
    await overflow(`/admin/tracking + dialog (${geo})`);
    expect(box!.x, geo).toBeGreaterThanOrEqual(-1);
    expect(box!.x + box!.width, geo).toBeLessThanOrEqual(vw + 1);
  });
});
