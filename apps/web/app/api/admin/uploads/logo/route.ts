import { ApiError, LOGO_UPLOAD } from '@kiskis/shared';
import { api, json } from '@/server/http';
import { requireAdmin } from '@/server/session';
import { uploadLogo } from '@/server/services/admin/uploads';

export const dynamic = 'force-dynamic';

/** Предел тела запроса: файл + запас под multipart-обвязку. */
const MAX_BODY_BYTES = LOGO_UPLOAD.maxBytes + 64 * 1024;

const tooLarge = () => new ApiError('VALIDATION_ERROR', 'File is too large');

/** Читает тело потоком со счётчиком байт; при превышении предела обрывает чтение (chunked без Content-Length). */
async function readLimited(req: Request): Promise<Uint8Array> {
  if (!req.body) throw new ApiError('VALIDATION_ERROR', 'Body must be multipart/form-data');
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_BODY_BYTES) {
      await reader.cancel().catch(() => undefined);
      throw tooLarge();
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.byteLength;
  }
  return out;
}

export const POST = api(async (ctx) => {
  await requireAdmin(ctx);
  // Ранний отказ по заголовку, чтобы не читать заведомо большое тело.
  const len = Number(ctx.req.headers.get('content-length') ?? 0);
  if (len > MAX_BODY_BYTES) throw tooLarge();
  const contentType = ctx.req.headers.get('content-type') ?? '';
  const bytes = await readLimited(ctx.req);
  let form: FormData;
  try {
    form = await new Response(bytes as BlobPart, {
      headers: { 'content-type': contentType },
    }).formData();
  } catch {
    throw new ApiError('VALIDATION_ERROR', 'Body must be multipart/form-data');
  }
  const file = form.get('file');
  return json(await uploadLogo(file instanceof File ? file : null));
});
