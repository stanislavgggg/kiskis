import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { ERROR_CODES } from '@kiskis/shared';
import messages from '../../messages/en.json';
import { apiFetch, ApiClientError, parseServerNow } from './client';

afterEach(() => vi.unstubAllGlobals());

describe('apiErrors messages', () => {
  it('есть человеческий текст для каждого error.code контракта + NETWORK/UNKNOWN', () => {
    const texts = messages.apiErrors as Record<string, string>;
    for (const code of [...Object.values(ERROR_CODES), 'NETWORK', 'UNKNOWN']) {
      expect(texts[code], code).toBeTruthy();
    }
  });
});

describe('apiFetch', () => {
  it('маппит error.code контракта и отдаёт серверное время из Date', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ error: { code: 'ROUND_LOCKED', message: 'x' } }), {
          status: 422,
        }),
      ),
    );
    await expect(apiFetch('/x', z.unknown())).rejects.toMatchObject({
      code: 'ROUND_LOCKED',
      status: 422,
    });
  });

  it('сетевой сбой → NETWORK', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')));
    await expect(apiFetch('/x', z.unknown())).rejects.toBeInstanceOf(ApiClientError);
    await expect(apiFetch('/x', z.unknown())).rejects.toMatchObject({ code: 'NETWORK' });
  });

  it('ответ не по схеме → UNKNOWN; успешный разбор + serverNow', async () => {
    const date = 'Wed, 11 Dec 2026 12:00:00 GMT';
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response('{"a":1}', { status: 200, headers: { date } })),
    );
    const ok = await apiFetch('/x', z.object({ a: z.number() }));
    expect(ok.data.a).toBe(1);
    expect(ok.serverNow).toBe(Date.parse(date));
    await expect(apiFetch('/x', z.object({ a: z.string() }))).rejects.toMatchObject({
      code: 'UNKNOWN',
    });
  });

  it('неизвестный код ошибки → UNKNOWN', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response('{"error":{"code":"WAT"}}', { status: 500 })),
    );
    await expect(apiFetch('/x', z.unknown())).rejects.toMatchObject({
      code: 'UNKNOWN',
      status: 500,
    });
  });
});

describe('parseServerNow', () => {
  const iso = '2026-12-11T12:00:00.000Z';
  const date = 'Wed, 11 Dec 2026 10:00:00 GMT';
  it('X-Server-Now имеет приоритет над Date', () => {
    const h = new Headers({ 'x-server-now': iso, date });
    expect(parseServerNow(h)).toBe(Date.parse(iso));
  });
  it('нет X-Server-Now → fallback на Date', () => {
    expect(parseServerNow(new Headers({ date }))).toBe(Date.parse(date));
  });
  it('невалидный X-Server-Now → fallback на Date', () => {
    expect(parseServerNow(new Headers({ 'x-server-now': 'nope', date }))).toBe(Date.parse(date));
  });
  it('ничего нет → null', () => {
    expect(parseServerNow(new Headers())).toBeNull();
  });
});
