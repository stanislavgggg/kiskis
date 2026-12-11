import { readLocalLogo } from '@/server/services/admin/uploads';

export const dynamic = 'force-dynamic';

/** Публичная раздача логотипов из локального тома (в режиме S3 URL ведёт напрямую в хранилище). */
export async function GET(_req: Request, { params }: { params: Promise<{ name: string }> }) {
  const { name } = await params;
  const logo = await readLocalLogo(name);
  if (!logo)
    return Response.json({ error: { code: 'NOT_FOUND', message: 'Not found' } }, { status: 404 });
  return new Response(new Uint8Array(logo.bytes), {
    headers: {
      'content-type': logo.contentType,
      'cache-control': 'public, max-age=31536000, immutable',
      'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'none'; sandbox",
    },
  });
}
