import { ApiError, LOGO_UPLOAD } from '@kiskis/shared';
import { api, json } from '@/server/http';
import { requireAdmin } from '@/server/session';
import { uploadLogo } from '@/server/services/admin/uploads';

export const dynamic = 'force-dynamic';

export const POST = api(async (ctx) => {
  await requireAdmin(ctx);
  // Ранний отказ по заголовку, чтобы не буферизовать заведомо большое тело (запас под multipart-обвязку).
  const len = Number(ctx.req.headers.get('content-length') ?? 0);
  if (len > LOGO_UPLOAD.maxBytes + 64 * 1024)
    throw new ApiError('VALIDATION_ERROR', 'File is too large');
  let form: FormData;
  try {
    form = await ctx.req.formData();
  } catch {
    throw new ApiError('VALIDATION_ERROR', 'Body must be multipart/form-data');
  }
  const file = form.get('file');
  return json(await uploadLogo(file instanceof File ? file : null));
});
