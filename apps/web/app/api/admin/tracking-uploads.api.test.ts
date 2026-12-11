import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { LOGO_UPLOAD } from '@kiskis/shared';
import * as links from './tracking-links/route';
import * as link from './tracking-links/[id]/route';
import * as logo from './uploads/logo/route';
import * as serve from '../uploads/logos/[name]/route';
import * as matches from './matches/route';
import {
  FakeClock,
  T0,
  auditRows,
  call,
  db,
  expectError,
  hasDb,
  mkAdmin,
  mkTrackingLink,
  mkUser,
  resetDb,
  useTestDeps,
} from '@/server/testing/db';

const clock = new FakeClock(T0);
let admin: string;

const create = (b: unknown) => call(links.POST, { method: 'POST', user: admin, body: b });
const patch = (id: string, b: unknown) =>
  call(link.PATCH, { method: 'PATCH', user: admin, params: { id }, body: b });
const del = (id: string) => call(link.DELETE, { method: 'DELETE', user: admin, params: { id } });

beforeEach(async () => {
  await resetDb();
  clock.set(T0);
  useTestDeps(clock);
  admin = (await mkAdmin()).id;
});

describe.skipIf(!hasDb)('admin: tracking links', () => {
  it('POST: свой code → 201 и аудит TRACKING_LINK_CREATE; без code — генерируется; url = /r/:code', async () => {
    const res = await create({ campaign: 'Spring', code: 'spring-1' });
    expect(res.status).toBe(201);
    const l = (await res.json()) as { id: string };
    expect(l).toMatchObject({
      campaign: 'Spring',
      code: 'spring-1',
      url: '/r/spring-1',
      clicks: 0,
      registrations: 0,
      qualifiedCount: 0,
    });
    const gen = (await (await create({ campaign: 'Auto' })).json()) as {
      code: string;
      url: string;
    };
    expect(gen.code).toMatch(/^[A-Za-z0-9_-]{3,32}$/);
    expect(gen.url).toBe(`/r/${gen.code}`);
    const rows = await auditRows({ action: 'TRACKING_LINK_CREATE' });
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ actorId: admin, entityType: 'TrackingLink', entityId: l.id });
  });

  it('POST: занятый код → 409 DUPLICATE_CODE (в т.ч. при гонке), без записи аудита; невалидные → 400', async () => {
    await mkTrackingLink({ code: 'TAKEN' });
    await expectError(await create({ campaign: 'X', code: 'TAKEN' }), 409, 'DUPLICATE_CODE');
    const race = await Promise.all([
      create({ campaign: 'A', code: 'racing' }),
      create({ campaign: 'B', code: 'racing' }),
    ]);
    expect(race.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await auditRows({ action: 'TRACKING_LINK_CREATE' })).toHaveLength(1);
    for (const b of [
      {},
      { campaign: '' },
      { campaign: 'x', code: 'a b' },
      { campaign: 'x', code: 'ab' },
      { campaign: 'x', clicks: 5 },
    ])
      await expectError(await create(b), 400, 'VALIDATION_ERROR');
  });

  it('GET: список со счётчиками, пагинация', async () => {
    const a = await mkTrackingLink({ code: 'AAA1' });
    await db.trackingLink.update({
      where: { id: a.id },
      data: { clicks: 5, registrations: 2, qualifiedCount: 1 },
    });
    await mkTrackingLink({ code: 'BBB2' });
    const res = await call(links.GET, { user: admin, url: 'http://x/?limit=1' });
    const p1 = (await res.json()) as { items: { code: string }[]; nextCursor: string };
    expect(p1.items).toHaveLength(1);
    const p2 = (await (
      await call(links.GET, { user: admin, url: `http://x/?limit=1&cursor=${p1.nextCursor}` })
    ).json()) as { items: Record<string, unknown>[]; nextCursor: null };
    expect(p2.nextCursor).toBeNull();
    const all = [...p1.items, ...p2.items] as Record<string, unknown>[];
    expect(all.find((i) => i.code === 'AAA1')).toMatchObject({
      clicks: 5,
      registrations: 2,
      qualifiedCount: 1,
      url: '/r/AAA1',
    });
    expect(await auditRows()).toHaveLength(0);
  });

  it('PATCH: меняет campaign (аудит TRACKING_LINK_UPDATE); повтор — без записи; code менять нельзя; 404', async () => {
    const l = await mkTrackingLink();
    expect(
      ((await (await patch(l.id, { campaign: 'Renamed' })).json()) as { campaign: string })
        .campaign,
    ).toBe('Renamed');
    const rows = await auditRows({ action: 'TRACKING_LINK_UPDATE' });
    expect(rows).toHaveLength(1);
    expect(rows[0]!.meta).toEqual({ changes: { campaign: { from: l.campaign, to: 'Renamed' } } });
    await patch(l.id, { campaign: 'Renamed' });
    expect(await auditRows({ action: 'TRACKING_LINK_UPDATE' })).toHaveLength(1);
    await expectError(await patch(l.id, { code: 'new' }), 400, 'VALIDATION_ERROR');
    await expectError(await patch(l.id, {}), 400, 'VALIDATION_ERROR');
    await expectError(await patch('nope', { campaign: 'x' }), 404, 'NOT_FOUND');
  });

  it('DELETE: без регистраций — удаляет (TRACKING_LINK_DELETE); с регистрациями → 409 TRACKING_LINK_IN_USE', async () => {
    const free = await mkTrackingLink();
    expect((await del(free.id)).status).toBe(200);
    expect(await db.trackingLink.findUnique({ where: { id: free.id } })).toBeNull();
    const rows = await auditRows({ action: 'TRACKING_LINK_DELETE' });
    expect(rows).toHaveLength(1);
    expect(rows[0]!.entityId).toBe(free.id);
    await expectError(await del(free.id), 404, 'NOT_FOUND');
    expect(await auditRows({ action: 'TRACKING_LINK_DELETE' })).toHaveLength(1);

    const used = await mkTrackingLink();
    await mkUser({ trackingLinkId: used.id });
    await db.trackingLink.update({ where: { id: used.id }, data: { registrations: 1 } });
    await expectError(await del(used.id), 409, 'TRACKING_LINK_IN_USE');
    expect(await db.trackingLink.findUnique({ where: { id: used.id } })).not.toBeNull();
    expect(await auditRows({ action: 'TRACKING_LINK_DELETE' })).toHaveLength(1);
  });
});

// ---- Загрузка логотипов ----
const PNG = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 0x49, 0x48, 0x44, 0x52,
]);
const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46]);
const WEBP = Uint8Array.from([
  0x52, 0x49, 0x46, 0x46, 4, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20,
]);
const SVG = new TextEncoder().encode(
  '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
);

function upload(
  opts: {
    user?: string | null;
    bytes?: Uint8Array;
    type?: string;
    name?: string;
    field?: string;
  } = {},
) {
  const form = new FormData();
  form.set(
    opts.field ?? 'file',
    new File([(opts.bytes ?? PNG) as BlobPart], opts.name ?? 'logo.png', {
      type: opts.type ?? 'image/png',
    }),
  );
  const headers: Record<string, string> = {};
  if (opts.user !== null) headers['x-test-user'] = opts.user ?? admin;
  return logo.POST(
    new Request('http://localhost/api/admin/uploads/logo', { method: 'POST', headers, body: form }),
    { params: Promise.resolve({}) },
  );
}

describe.skipIf(!hasDb)('admin: uploads/logo', () => {
  let dir: string;
  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'lp-uploads-'));
    process.env.UPLOADS_DIR = dir;
  });
  afterAll(async () => {
    delete process.env.UPLOADS_DIR;
    await rm(dir, { recursive: true, force: true });
  });

  it('chunked без Content-Length: тело больше лимита → 400 VALIDATION_ERROR, поток обрывается (BE-22)', async () => {
    let sent = 0;
    const chunk = new Uint8Array(32 * 1024);
    const body = new ReadableStream<Uint8Array>({
      pull(c) {
        sent += chunk.byteLength;
        c.enqueue(chunk);
        if (sent > 100 * LOGO_UPLOAD.maxBytes) c.close(); // страховка: без лимита тест не зависнет
      },
    });
    const req = new Request('http://localhost/api/admin/uploads/logo', {
      method: 'POST',
      headers: { 'x-test-user': admin, 'content-type': 'multipart/form-data; boundary=x' },
      body,
      duplex: 'half',
    } as RequestInit);
    expect(req.headers.get('content-length')).toBeNull();
    await expectError(
      await logo.POST(req, { params: Promise.resolve({}) }),
      400,
      'VALIDATION_ERROR',
    );
    expect(sent).toBeLessThan(LOGO_UPLOAD.maxBytes + 64 * 1024 + 1024 * 1024);
  });

  it.each([
    ['image/png', PNG, 'png'],
    ['image/jpeg', JPEG, 'jpg'],
    ['image/webp', WEBP, 'webp'],
  ])(
    '%s → 200 { url }, файл раздаётся публично с верным Content-Type',
    async (type, bytes, ext) => {
      const res = await upload({ type, bytes, name: `evil.svg` });
      expect(res.status).toBe(200);
      const { url } = (await res.json()) as { url: string };
      expect(url).toMatch(new RegExp(`^/api/uploads/logos/[a-f0-9]{32}\\.${ext}$`));
      expect(await readFile(path.join(dir, 'logos', path.basename(url)))).toEqual(
        Buffer.from(bytes),
      );
      const served = await serve.GET(new Request('http://x' + url), {
        params: Promise.resolve({ name: path.basename(url) }),
      });
      expect(served.status).toBe(200);
      expect(served.headers.get('content-type')).toBe(type);
      expect(served.headers.get('x-content-type-options')).toBe('nosniff');
      expect(new Uint8Array(await served.arrayBuffer())).toEqual(bytes);
      expect(await auditRows()).toHaveLength(0); // загрузка журнал не пишет (исключение контракта)
    },
  );

  it('загруженный URL принимается формой матча и попадает в аудит MATCH_CREATE', async () => {
    const { url } = (await (await upload()).json()) as { url: string };
    const res = await call(matches.POST, {
      method: 'POST',
      user: admin,
      body: {
        sport: 'FOOTBALL',
        league: 'L',
        home: 'H',
        away: 'A',
        startsAt: new Date(T0.getTime() + 3600_000).toISOString(),
        homeLogoUrl: url,
      },
    });
    expect(res.status).toBe(201);
    expect((await auditRows({ action: 'MATCH_CREATE' }))[0]!.meta).toMatchObject({
      homeLogoUrl: url,
    });
  });

  it('SVG запрещён: по MIME, под видом PNG и по расширению → 400, файл не сохраняется', async () => {
    const before = (await readdir(path.join(dir, 'logos')).catch(() => [])).length;
    await expectError(
      await upload({ type: 'image/svg+xml', bytes: SVG, name: 'a.svg' }),
      400,
      'VALIDATION_ERROR',
    );
    await expectError(
      await upload({ type: 'image/png', bytes: SVG, name: 'a.png' }),
      400,
      'VALIDATION_ERROR',
    );
    await expectError(
      await upload({ type: 'image/svg+xml', bytes: PNG, name: 'a.png' }),
      400,
      'VALIDATION_ERROR',
    );
    expect((await readdir(path.join(dir, 'logos')).catch(() => [])).length).toBe(before);
  });

  it('другие типы (gif/pdf/пусто/несовпадение сигнатуры), нет поля file, не multipart → 400', async () => {
    await expectError(
      await upload({ type: 'image/gif', bytes: Uint8Array.from([0x47, 0x49, 0x46, 0x38]) }),
      400,
      'VALIDATION_ERROR',
    );
    await expectError(
      await upload({ type: 'application/pdf', bytes: new TextEncoder().encode('%PDF') }),
      400,
      'VALIDATION_ERROR',
    );
    await expectError(await upload({ bytes: new Uint8Array(0) }), 400, 'VALIDATION_ERROR');
    await expectError(await upload({ type: 'image/jpeg', bytes: PNG }), 400, 'VALIDATION_ERROR'); // PNG под видом JPEG
    await expectError(await upload({ field: 'other' }), 400, 'VALIDATION_ERROR');
    await expectError(
      await call(logo.POST, { method: 'POST', user: admin, body: { file: 'x' } }),
      400,
      'VALIDATION_ERROR',
    );
  });

  it('лимит 1 МБ: ровно 1 МБ проходит, на байт больше → 400', async () => {
    const make = (n: number) => {
      const b = new Uint8Array(n);
      b.set(PNG);
      return b;
    };
    expect((await upload({ bytes: make(LOGO_UPLOAD.maxBytes) })).status).toBe(200);
    await expectError(
      await upload({ bytes: make(LOGO_UPLOAD.maxBytes + 1) }),
      400,
      'VALIDATION_ERROR',
    );
  });

  it('401 / 403 до разбора файла', async () => {
    const player = await mkUser();
    await expectError(await upload({ user: null }), 401, 'UNAUTHENTICATED');
    await expectError(await upload({ user: player.id }), 403, 'FORBIDDEN');
  });

  it('раздача: чужое имя / path traversal / отсутствующий файл → 404', async () => {
    for (const name of [
      '../../etc/passwd',
      'a.png',
      'x'.repeat(32) + '.svg',
      'f'.repeat(32) + '.png',
    ])
      expect(
        (await serve.GET(new Request('http://x'), { params: Promise.resolve({ name }) })).status,
      ).toBe(404);
  });
});
