/** Backend QA, контур 1: BE-32 — серверное время `X-Server-Now` (GGG-30, docs/QA_CHECKLIST.md). */
import { serverNowHeaderSchema } from '@kiskis/shared';
import { describe, expect, it } from 'vitest';
import { SIM, adminActor, expectOk, get, player, post, seed, type Res } from './helpers';

const HEADER = 'x-server-now';
const SEED_NOW = Date.parse('2027-03-10T12:00:00Z');
const MIN = 60_000;

function serverNow(r: Res, what: string): number {
  const raw = r.headers.get(HEADER);
  expect(raw, `${what}: заголовок X-Server-Now отсутствует (status ${r.status})`).toBeTruthy();
  const parsed = serverNowHeaderSchema.safeParse(raw);
  expect(parsed.success, `${what}: X-Server-Now не проходит serverNowHeaderSchema: ${raw}`).toBe(
    true,
  );
  return Date.parse(raw!);
}

describe('BE-32 X-Server-Now', () => {
  it('заголовок есть в успешных ответах и в 404; значение идёт по Clock; shift +3600 c; reset → реальное время', async () => {
    const s = await seed();
    const adm = await adminActor();
    const p1 = await player(s.ids.users.p1);
    const { tRunning, tDraft } = s.ids.tournaments;

    // После seed: Clock = 2027-03-10T12:00:00Z (+ время прохода теста), тела без новых полей.
    const calls: Array<[string, Res]> = [
      ['GET /api/tournaments', await get(p1, '/api/tournaments')],
      [`GET /api/tournaments/:tRunning`, await get(p1, `/api/tournaments/${tRunning}`)],
      [`GET /api/tournaments/:tRunning/me`, await get(p1, `/api/tournaments/${tRunning}/me`)],
      ['GET /api/me', await get(p1, '/api/me')],
      ['GET /api/admin/dashboard', await get(adm, '/api/admin/dashboard')],
    ];
    for (const [what, r] of calls) {
      expectOk(r, what);
      const t = serverNow(r, what);
      expect(t, `${what}: значение вне [seed, seed+60c]`).toBeGreaterThanOrEqual(SEED_NOW);
      expect(t, `${what}: значение вне [seed, seed+60c]`).toBeLessThanOrEqual(SEED_NOW + MIN);
      expect(JSON.stringify(r.body), `${what}: в теле появились поля server now`).not.toMatch(
        /serverNow/i,
      );
    }

    // Ответ с ошибкой тоже несёт заголовок (DRAFT-турнир скрыт → 404).
    const notFound = await get(p1, `/api/tournaments/${tDraft}`);
    expect(notFound.status).toBe(404);
    const t404 = serverNow(notFound, '404');
    expect(t404).toBeGreaterThanOrEqual(SEED_NOW);
    expect(t404).toBeLessThanOrEqual(SEED_NOW + MIN);

    // Сдвиг на +3600 c.
    const before = serverNow(await get(p1, '/api/tournaments'), 'до сдвига');
    expectOk(await post(adm, `${SIM}/clock`, { shiftSeconds: 3600 }), 'shift');
    const after = serverNow(await get(p1, '/api/tournaments'), 'после сдвига');
    expect(after - before).toBeGreaterThanOrEqual(3600_000 - 5_000);
    expect(after - before).toBeLessThanOrEqual(3600_000 + 60_000);

    // reset → реальное время (±60 c).
    expectOk(await post(adm, `${SIM}/clock/reset`, {}), 'clock/reset');
    const real = serverNow(await get(p1, '/api/tournaments'), 'после reset');
    expect(Math.abs(real - Date.now())).toBeLessThanOrEqual(MIN);
  });

  it('заголовок есть и у анонимного 401', async () => {
    const r = await get({ cookie: null }, '/api/me');
    expect(r.status).toBe(401);
    serverNow(r, '401');
  });
});
