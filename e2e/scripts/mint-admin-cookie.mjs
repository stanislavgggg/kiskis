/* global process, console */
// Выпускает cookie сессии админа (Auth.js JWT) для E2E. Запуск из apps/web (там резолвится next-auth):
//   cd apps/web && E2E_AUTH_SECRET=... E2E_ADMIN_USER_ID=... E2E_BASE_URL=... \
//     node --input-type=module < ../../e2e/scripts/mint-admin-cookie.mjs
// Печатает `name=value` — кладётся в E2E_ADMIN_COOKIE.
import { encode } from 'next-auth/jwt';

const { E2E_AUTH_SECRET: secret, E2E_ADMIN_USER_ID: sub, E2E_BASE_URL: base = '' } = process.env;
if (!secret || !sub) {
  console.error('E2E_AUTH_SECRET and E2E_ADMIN_USER_ID are required');
  process.exit(1);
}
const name = base.startsWith('https://') ? '__Secure-authjs.session-token' : 'authjs.session-token';
const token = await encode({ token: { sub }, secret, salt: name, maxAge: 6 * 3600 });
console.log(`${name}=${token}`);
