/**
 * API-хелперы E2E: данные и время — только через staging-симулятор (API_CONTRACT §7).
 * Env: E2E_BASE_URL, E2E_ADMIN_COOKIE (`name=value`, см. scripts/mint-admin-cookie.mjs),
 * E2E_TELEGRAM_BOT_TOKEN (= AUTH_TELEGRAM_BOT_TOKEN окружения; нужен для сценариев «новая регистрация»).
 */
import { createHash, createHmac, randomInt } from 'node:crypto';
import { expect } from '@playwright/test';

export const BASE_URL = (process.env.E2E_BASE_URL ?? '').replace(/\/$/, '');
export const SIM = '/api/staging/simulator';
export const H = 3600_000;
export const TG_TOKEN = process.env.E2E_TELEGRAM_BOT_TOKEN ?? '';
export const WALLET = '0x' + 'c'.repeat(40);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Json = Record<string, any>;

export interface Seed {
  now: string;
  ids: {
    users: Record<'p1' | 'p2' | 'p3' | 'p4' | 'p5' | 'p6' | 'p7' | 'p8', string>;
    tournaments: Record<'tDraft' | 'tOpen' | 'tOpenBasket' | 'tRunning' | 'tFinished', string>;
    rounds: Record<string, string>;
    matches: Record<string, string>;
    payouts: Record<string, string>;
    links: Record<string, string>;
  };
}

export const adminCookie = (): string => {
  const c = process.env.E2E_ADMIN_COOKIE;
  if (!c) throw new Error('E2E_ADMIN_COOKIE is required (see e2e/scripts/mint-admin-cookie.mjs)');
  return c;
};

export function cookieParts(pair: string): { name: string; value: string } {
  const i = pair.indexOf('=');
  return { name: pair.slice(0, i), value: pair.slice(i + 1) };
}

export interface Res {
  status: number;
  body: Json;
  text: string;
  headers: Headers;
}

/** Запрос от имени cookie (админ — по умолчанию). */
export async function api(
  method: string,
  path: string,
  body?: unknown,
  cookie: string | null = adminCookie(),
): Promise<Res> {
  const headers: Record<string, string> = {};
  if (cookie) headers.cookie = cookie;
  if (body !== undefined) headers['content-type'] = 'application/json';
  const r = await fetch(BASE_URL + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: 'manual',
  });
  const text = await r.text();
  let json: Json = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    /* не JSON */
  }
  return { status: r.status, body: json, text, headers: r.headers };
}

export function ok(r: Res, what: string): Res {
  expect(r.status, `${what} -> ${r.status} ${r.text.slice(0, 300)}`).toBeLessThan(300);
  return r;
}

export async function seed(): Promise<Seed> {
  return ok(await api('POST', `${SIM}/seed`, {}), 'seed').body as Seed;
}

/** Cookie сессии не-админа seed (`name=value`) через simulator/login-as. */
export async function loginAsCookie(userId: string): Promise<string> {
  const r = await fetch(BASE_URL + `${SIM}/login-as`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: adminCookie() },
    body: JSON.stringify({ userId }),
    redirect: 'manual',
  });
  expect(r.status, `login-as ${await r.clone().text()}`).toBe(200);
  const m = /^([^=]+=[^;]+);/.exec(r.headers.get('set-cookie') ?? '');
  expect(m, 'login-as set-cookie').toBeTruthy();
  return m![1];
}

export const shift = async (seconds: number) =>
  ok(await api('POST', `${SIM}/clock`, { shiftSeconds: seconds }), 'clock shift');
export const settle = async (roundId: string) =>
  ok(await api('POST', `${SIM}/rounds/${roundId}/settle`, {}), 'settle');
export const finish = async (
  matchId: string,
  winner: 'HOME' | 'DRAW' | 'AWAY',
  score: [number, number],
) =>
  ok(
    await api('POST', `${SIM}/matches/${matchId}/result`, {
      status: 'FINISHED',
      winner,
      homeScore: score[0],
      awayScore: score[1],
    }),
    `result ${matchId}`,
  );

export async function waitFor<T>(
  fn: () => Promise<T | null | undefined | false>,
  what: string,
  timeoutMs = 25_000,
): Promise<T> {
  const t0 = Date.now();
  let last: unknown;
  while (Date.now() - t0 < timeoutMs) {
    last = await fn();
    if (last) return last as T;
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`timeout waiting for ${what}; last=${JSON.stringify(last)}`);
}

export async function tournament(id: string, cookie?: string | null): Promise<Json> {
  return ok(await api('GET', `/api/tournaments/${id}`, undefined, cookie), 'tournament').body;
}

export async function trackingLink(code: string): Promise<Json> {
  const items = ok(await api('GET', '/api/admin/tracking-links?limit=200'), 'tracking-links').body
    .items as Json[];
  const l = items.find((x) => x.code === code);
  expect(l, `tracking link ${code}`).toBeTruthy();
  return l!;
}

export async function createLink(campaign: string): Promise<{ id: string; code: string }> {
  const code = 'E2E' + randomInt(1e6, 9e6);
  const r = ok(await api('POST', '/api/admin/tracking-links', { campaign, code }), 'create link');
  return { id: r.body.id, code };
}

/** Текущее серверное время (`X-Server-Now`, время Clock симулятора). */
export async function serverNow(): Promise<Date> {
  const r = await fetch(BASE_URL + '/api/tournaments');
  const h = r.headers.get('x-server-now');
  expect(h, 'X-Server-Now').toBeTruthy();
  return new Date(h!);
}

/** Подписанные данные Telegram Login (auth_date — по Clock окружения, он проверяется сервером). */
export async function telegramFields(): Promise<Record<string, string>> {
  const f: Record<string, string> = {
    id: String(800_000_000 + randomInt(1, 99_000_000)),
    first_name: 'E2E',
    auth_date: String(Math.floor((await serverNow()).getTime() / 1000)),
  };
  const check = Object.keys(f)
    .sort()
    .map((k) => `${k}=${f[k]}`)
    .join('\n');
  const key = createHash('sha256').update(TG_TOKEN).digest();
  f.hash = createHmac('sha256', key).update(check).digest('hex');
  return f;
}

/** Создать ручной матч и добавить его в PENDING-раунд (к уже существующим матчам). */
export async function addMatchToRound(
  tournamentId: string,
  roundId: string,
  m: { home: string; away: string; league?: string; sport?: 'FOOTBALL' | 'BASKETBALL' },
  startsAt: Date,
): Promise<string> {
  const created = ok(
    await api('POST', '/api/admin/matches', {
      sport: m.sport ?? 'FOOTBALL',
      league: m.league ?? 'E2E League',
      home: m.home,
      away: m.away,
      startsAt: startsAt.toISOString(),
    }),
    'create match',
  ).body;
  const t = await tournament(tournamentId);
  const round = (t.rounds as Json[]).find((r) => r.id === roundId)!;
  const ids = (round.matches as Json[]).map((x) => x.id);
  ok(
    await api('PUT', `/api/admin/rounds/${roundId}/matches`, { matchIds: [...ids, created.id] }),
    'put matches',
  );
  return created.id as string;
}
