/* global console, process */
// Allowlist целевого стенда E2E: только staging и PR-preview Railway. Всё остальное (включая production) — exit 1.
import { URL } from 'node:url';

const raw = process.env.E2E_BASE_URL ?? '';
const STAGING = 'web-staging-ad5622aa.up.railway.app';
const PREVIEW = /^[a-z0-9-]+-pr-\d+\.up\.railway\.app$/;
function fail(why) {
  console.error(`::error title=E2E target not allowed::${why}`);
  process.exit(1);
}
let u;
try {
  u = new URL(raw);
} catch {
  fail('E2E_BASE_URL is empty or not a URL');
}
if (u.protocol !== 'https:') fail('only https is allowed');
if (u.username || u.password) fail('userinfo is not allowed');
if (u.port) fail('port is not allowed');
if (u.search || u.hash) fail('query/fragment is not allowed');
if (u.pathname !== '/') fail('path is not allowed');
if (raw.replace(/\/$/, '') !== `https://${u.hostname}`)
  fail('URL must be exactly https://<host>[/] in lower-case');
if (u.hostname !== STAGING && !PREVIEW.test(u.hostname)) {
  fail(`host ${u.hostname} is not staging or a Railway PR preview`);
}
console.log(`E2E target ok: ${u.hostname}`);
