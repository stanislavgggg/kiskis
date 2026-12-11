import {
  TRACKING_COOKIE_CODE,
  TRACKING_COOKIE_VISITOR,
  TRACKING_CODE_MAX_AGE,
  VISITOR_MAX_AGE,
  newVisitorId,
  recordClick,
} from '@/server/services/tracking';
import { getDeps } from '@/server/deps';

export const dynamic = 'force-dynamic';

const cookie = (name: string, value: string, maxAge: number) =>
  `${name}=${encodeURIComponent(value)}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${
    process.env.APP_ENV === 'development' ? '' : '; Secure'
  }`;

function readCookie(req: Request, name: string): string | null {
  const m = req.headers.get('cookie')?.match(new RegExp(`(?:^|; )${name}=([^;]*)`));
  return m?.[1] ? decodeURIComponent(m[1]) : null;
}

/** Публичная трекинг-ссылка (API_CONTRACT §5): уникальный клик, cookie посетителя и кода, редирект на лендинг. */
export async function GET(req: Request, ctx: { params: Promise<{ code: string }> }) {
  const { code } = await ctx.params;
  const headers = new Headers({ Location: '/' });
  const visitorId = readCookie(req, TRACKING_COOKIE_VISITOR) ?? newVisitorId();
  const known = await recordClick(await getDeps(), code, visitorId);
  if (known) {
    headers.append('Set-Cookie', cookie(TRACKING_COOKIE_VISITOR, visitorId, VISITOR_MAX_AGE));
    headers.append('Set-Cookie', cookie(TRACKING_COOKIE_CODE, code, TRACKING_CODE_MAX_AGE));
  }
  return new Response(null, { status: 302, headers });
}
