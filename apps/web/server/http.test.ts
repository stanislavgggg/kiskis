import { describe, expect, it } from 'vitest';
import { SERVER_NOW_HEADER, serverNowHeaderSchema } from '@kiskis/shared';
import { ApiError } from '@kiskis/shared';
import { setTestDeps, type Deps } from './deps';
import { api, json } from './http';

const NOW = new Date('2027-03-10T12:00:00.000Z');
const ctx = { params: Promise.resolve({}) };

describe('X-Server-Now', () => {
  setTestDeps({ clock: { now: () => NOW } } as unknown as Deps);
  const req = new Request('http://x/api/t');

  it('есть в успешном ответе', async () => {
    const res = await api(async () => json({ ok: true }))(req, ctx);
    const v = res.headers.get(SERVER_NOW_HEADER);
    expect(v).toBe('2027-03-10T12:00:00.000Z');
    expect(serverNowHeaderSchema.safeParse(v).success).toBe(true);
  });

  it('есть в ответе с ошибкой контракта', async () => {
    const res = await api(async () => {
      throw new ApiError('NOT_FOUND', 'nope');
    })(req, ctx);
    expect(res.status).toBe(404);
    expect(res.headers.get(SERVER_NOW_HEADER)).toBe('2027-03-10T12:00:00.000Z');
  });

  it('работает с immutable-заголовками', async () => {
    const res = await api(async () => Response.redirect('http://x/y', 302))(req, ctx);
    expect(res.headers.get(SERVER_NOW_HEADER)).toBe('2027-03-10T12:00:00.000Z');
  });
});
