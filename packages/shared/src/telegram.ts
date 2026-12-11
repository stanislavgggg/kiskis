import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import type { Clock } from './clock';

/** Данные виджета Telegram Login (API_CONTRACT §1). */
export const telegramLoginSchema = z.object({
  id: z.union([z.number().int(), z.string().regex(/^\d+$/)]).transform(String),
  first_name: z.string().optional(),
  last_name: z.string().optional(),
  username: z.string().optional(),
  photo_url: z.string().optional(),
  auth_date: z.union([z.number().int(), z.string().regex(/^\d+$/)]).transform(Number),
  hash: z.string().regex(/^[a-f0-9]{64}$/i),
});
export type TelegramLogin = z.infer<typeof telegramLoginSchema>;

/** Поля виджета, участвующие в подписи. Прочее (csrfToken, callbackUrl от Auth.js) игнорируется. */
export const TELEGRAM_WIDGET_FIELDS = [
  'id',
  'first_name',
  'last_name',
  'username',
  'photo_url',
  'auth_date',
  'hash',
] as const;

export function pickTelegramWidgetFields(raw: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of TELEGRAM_WIDGET_FIELDS) if (raw[k] !== undefined) out[k] = raw[k];
  return out;
}

export const TELEGRAM_MAX_AGE_SECONDS = 86400;

/** Строка проверки: поля кроме `hash`, отсортированы, `key=value` через `\n`. */
export function telegramDataCheckString(raw: Record<string, unknown>): string {
  return Object.keys(raw)
    .filter((k) => k !== 'hash' && raw[k] !== undefined && raw[k] !== null)
    .sort()
    .map((k) => `${k}=${String(raw[k])}`)
    .join('\n');
}

export function telegramHash(raw: Record<string, unknown>, botToken: string): string {
  const key = createHash('sha256').update(botToken).digest();
  return createHmac('sha256', key).update(telegramDataCheckString(raw)).digest('hex');
}

export type TelegramVerifyResult =
  | { ok: true; data: TelegramLogin }
  | { ok: false; reason: 'malformed' | 'bad_signature' | 'expired' };

/** Проверка подписи (константное время) и срока `auth_date` по `Clock`. */
export function verifyTelegramLogin(
  raw: unknown,
  botToken: string,
  clock: Clock,
): TelegramVerifyResult {
  if (typeof raw !== 'object' || raw === null) return { ok: false, reason: 'malformed' };
  const fields = pickTelegramWidgetFields(raw as Record<string, unknown>);
  const parsed = telegramLoginSchema.safeParse(fields);
  if (!parsed.success) return { ok: false, reason: 'malformed' };
  const expected = Buffer.from(telegramHash(fields, botToken), 'hex');
  const actual = Buffer.from(parsed.data.hash.toLowerCase(), 'hex');
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual))
    return { ok: false, reason: 'bad_signature' };
  const ageSeconds = Math.floor(clock.now().getTime() / 1000) - parsed.data.auth_date;
  if (ageSeconds > TELEGRAM_MAX_AGE_SECONDS) return { ok: false, reason: 'expired' };
  return { ok: true, data: parsed.data };
}
