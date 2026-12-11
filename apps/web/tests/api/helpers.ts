/**
 * Хелперы Backend QA-набора (GGG-18): настоящие HTTP-запросы к окружению `QA_BASE_URL`
 * (staging / preview / локальный стенд). Состояние и время — только через staging-симулятор.
 *
 * Env:
 *  - QA_BASE_URL          — корень окружения, например https://pr-12.up.railway.app (обязательно)
 *  - QA_ADMIN_COOKIE      — готовая cookie админа `authjs.session-token=...` (вариант 1), либо
 *  - QA_AUTH_SECRET + QA_ADMIN_USER_ID — выпустить cookie админа самим (вариант 2; тот же AUTH_SECRET, что у окружения)
 */
import { expect } from 'vitest';

export const BASE_URL = (process.env.QA_BASE_URL ?? '').replace(/\/$/, '');
export const SIM = '/api/staging/simulator';
export const H = 3600_000;

export type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
export interface Res {
  status: number;
  body: Json;
  headers: Headers;
  text: string;
}

export interface Actor {
  cookie: string | null;
}

export const anon: Actor = { cookie: null };
let admin: Actor | null = null;

export async function adminActor(): Promise<Actor> {
  if (admin) return admin;
  if (process.env.QA_ADMIN_COOKIE) {
    admin = { cookie: process.env.QA_ADMIN_COOKIE };
  } else if (process.env.QA_AUTH_SECRET && process.env.QA_ADMIN_USER_ID) {
    const secure = BASE_URL.startsWith('https://');
    const name = secure ? '__Secure-authjs.session-token' : 'authjs.session-token';
    const { encode } = await import('next-auth/jwt');
    const token = await encode({
      token: { sub: process.env.QA_ADMIN_USER_ID },
      secret: process.env.QA_AUTH_SECRET,
      salt: name,
      maxAge: 3600,
    });
    admin = { cookie: `${name}=${token}` };
  } else {
    throw new Error('Set QA_ADMIN_COOKIE or QA_AUTH_SECRET + QA_ADMIN_USER_ID');
  }
  return admin;
}

export async function api(
  actor: Actor,
  method: string,
  path: string,
  body?: unknown,
  extraHeaders: Record<string, string> = {},
): Promise<Res> {
  const headers: Record<string, string> = { ...extraHeaders };
  if (actor.cookie) headers.cookie = actor.cookie;
  let payload: BodyInit | undefined;
  if (body instanceof FormData) payload = body;
  else if (body !== undefined) {
    headers['content-type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const r = await fetch(BASE_URL + path, { method, headers, body: payload, redirect: 'manual' });
  const text = await r.text();
  let json: Json = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    /* не JSON */
  }
  return { status: r.status, body: json, headers: r.headers, text };
}

export const get = (a: Actor, p: string) => api(a, 'GET', p);
export const post = (a: Actor, p: string, b?: unknown) => api(a, 'POST', p, b ?? {});
export const put = (a: Actor, p: string, b?: unknown) => api(a, 'PUT', p, b);
export const patch = (a: Actor, p: string, b?: unknown) => api(a, 'PATCH', p, b);
export const del = (a: Actor, p: string) => api(a, 'DELETE', p);

export function expectOk(r: Res, what = ''): Res {
  expect(r.status, `${what} -> ${r.status} ${r.text.slice(0, 300)}`).toBeLessThan(300);
  return r;
}
export function expectErr(r: Res, status: number, code: string): void {
  expect(r.status, `expected ${status} ${code}, got ${r.status} ${r.text.slice(0, 300)}`).toBe(
    status,
  );
  expect(r.body?.error?.code).toBe(code);
}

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

/** Пересоздать seed (Clock = 2027-03-10T12:00:00Z). */
export async function seed(): Promise<Seed> {
  const r = await post(await adminActor(), `${SIM}/seed`, {});
  expectOk(r, 'seed');
  return r.body as Seed;
}

const playerCache = new Map<string, Actor>();
/** Сессия не-админа seed через simulator/login-as. Кэш сбрасывается при каждом seed (id пользователей новые). */
export async function player(userId: string): Promise<Actor> {
  const hit = playerCache.get(userId);
  if (hit) return hit;
  const raw = await fetch(BASE_URL + `${SIM}/login-as`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: (await adminActor()).cookie! },
    body: JSON.stringify({ userId }),
    redirect: 'manual',
  });
  expect(raw.status, `login-as ${await raw.clone().text()}`).toBe(200);
  const setCookie = raw.headers.get('set-cookie') ?? '';
  const m = /^([^=]+=[^;]+);/.exec(setCookie);
  expect(m, 'login-as set-cookie').toBeTruthy();
  const a = { cookie: m![1] };
  playerCache.set(userId, a);
  return a;
}
export function resetPlayers(): void {
  playerCache.clear();
}

export async function setNow(now: Date | string): Promise<Res> {
  return expectOk(
    await post(await adminActor(), `${SIM}/clock`, { now: new Date(now).toISOString() }),
    'clock',
  );
}
export async function shift(seconds: number): Promise<Res> {
  return expectOk(
    await post(await adminActor(), `${SIM}/clock`, { shiftSeconds: seconds }),
    'shift',
  );
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Ждёт условие (воркер tick асинхронен). */
export async function waitFor<T>(
  fn: () => Promise<T | null | undefined | false>,
  what: string,
  timeoutMs = 20_000,
): Promise<T> {
  const t0 = Date.now();
  let last: unknown;
  while (Date.now() - t0 < timeoutMs) {
    last = await fn();
    if (last) return last as T;
    await sleep(300);
  }
  throw new Error(`timeout waiting for ${what}; last=${JSON.stringify(last)}`);
}

export async function tournament(a: Actor, id: string): Promise<Json> {
  return expectOk(await get(a, `/api/tournaments/${id}`)).body;
}
export async function roundOf(tid: string, roundId: string): Promise<Json> {
  const t = await tournament(await adminActor(), tid);
  const r = (t.rounds as Json[]).find((x) => x.id === roundId);
  expect(r, `round ${roundId} in tournament`).toBeTruthy();
  return r!;
}
export async function myEntry(a: Actor, tid: string): Promise<Json> {
  return expectOk(await get(a, `/api/tournaments/${tid}/me`)).body;
}

/** Исход матча через симулятор. */
export async function simResult(matchId: string, body: Json): Promise<Res> {
  return post(await adminActor(), `${SIM}/matches/${matchId}/result`, body);
}
export async function simSettle(roundId: string): Promise<Res> {
  return post(await adminActor(), `${SIM}/rounds/${roundId}/settle`, {});
}
export async function audit(query: string): Promise<Json[]> {
  const r = expectOk(await get(await adminActor(), `/api/admin/audit?${query}&limit=200`), 'audit');
  return r.body.items as Json[];
}
export async function lock(roundId: string, tid: string): Promise<void> {
  await waitFor(async () => (await roundOf(tid, roundId)).status === 'LOCKED', 'round LOCKED');
}

// ---------- сценарные хелперы ----------

export const WALLET_A = '0x' + 'a'.repeat(40);
export const WALLET_B = '0x' + 'b'.repeat(40);
export const FORBIDDEN_KEYS = ['email', 'walletAddress', 'lastIp', 'deviceHash'];

export type Pick3 = 'HOME' | 'DRAW' | 'AWAY';
export const predict = (a: Actor, roundId: string, predictions: Json[]) =>
  put(a, `/api/rounds/${roundId}/predictions`, { predictions });

/** Результат матча через симулятор (FINISHED c счётом, согласованным с winner). */
export async function finish(matchId: string, winner: Pick3, score?: [number, number]) {
  const [h, aw] = score ?? (winner === 'HOME' ? [1, 0] : winner === 'AWAY' ? [0, 1] : [1, 1]);
  return expectOk(
    await simResult(matchId, { status: 'FINISHED', winner, homeScore: h, awayScore: aw }),
    `result ${matchId}`,
  );
}
export async function cancelMatch(matchId: string) {
  return post(await adminActor(), `/api/admin/matches/${matchId}/cancel`, {});
}

/** Сдвинуть Clock на lockAt+1 c и дождаться LOCKED (или needsAdminDecision). */
export async function passLock(s: Seed, tid: string, roundId: string, lockAt?: string) {
  const r = await roundOf(tid, roundId);
  await setNow(new Date(new Date(lockAt ?? r.lockAt).getTime() + 1000));
  await waitFor(async () => (await roundOf(tid, roundId)).status === 'LOCKED', `${roundId} LOCKED`);
  void s;
}

export async function entryStatus(userId: string, tid: string): Promise<Json> {
  return myEntry(await player(userId), tid);
}
export async function adminRound(tid: string, roundId: string): Promise<Json> {
  const r = expectOk(await get(await adminActor(), `/api/admin/tournaments/${tid}/rounds`));
  const items = (r.body.items ?? r.body) as Json[];
  const x = items.find((i) => i.id === roundId);
  expect(x, `admin round ${roundId}`).toBeTruthy();
  return x!;
}
export async function adminMatch(id: string): Promise<Json> {
  const r = expectOk(
    await get(await adminActor(), `/api/admin/matches?limit=200`),
    'admin matches',
  );
  const m = (r.body.items as Json[]).find((x) => x.id === id);
  expect(m, `admin match ${id}`).toBeTruthy();
  return m!;
}
export async function adminMatchList(query: string): Promise<Json[]> {
  const r = expectOk(await get(await adminActor(), `/api/admin/matches?${query}&limit=200`));
  return r.body.items as Json[];
}
export async function me(a: Actor): Promise<Json> {
  return expectOk(await get(a, '/api/me')).body;
}
export function noForbidden(text: string): void {
  for (const k of FORBIDDEN_KEYS) expect(text, `forbidden key ${k}`).not.toContain(`"${k}"`);
}
// 1x1 PNG
export const PNG_1PX = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);
export function logoForm(buf: Buffer, type: string, name: string): FormData {
  const f = new FormData();
  f.set('file', new Blob([new Uint8Array(buf)], { type }), name);
  return f;
}

/** Число записей журнала по фильтру (seed журнал не чистит — сравниваем дельты). */
export async function auditCount(query: string, action?: string): Promise<number> {
  const items = await audit(query);
  return items.filter((l) => !action || l.action === action).length;
}
