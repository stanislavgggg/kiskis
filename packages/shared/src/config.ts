import { z } from 'zod';

export const APP_ENVS = ['development', 'staging', 'preview', 'production'] as const;
export type AppEnv = (typeof APP_ENVS)[number];

export const configSchema = z.object({
  APP_ENV: z.enum(APP_ENVS),
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().min(1),
  /** Ключ API-Sports (только env, в репо не хранится). Не нужен на staging/preview (fake-провайдер). */
  API_SPORTS_KEY: z.string().min(1).optional(),
  /**
   * GGG-165 (SPEC §12.5): сколько доверенных прокси добавляют адрес в `x-forwarded-for` (Railway — 1).
   * IP клиента для сигнала антифрода = элемент `[len − hops]` списка; 0 — заголовку не доверяем (IP-сигнала нет).
   */
  TRUSTED_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(1),
});

export type Config = z.infer<typeof configSchema>;

/** Валидирует env при старте; бросает понятную ошибку, если что-то не так. */
export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const parsed = configSchema.safeParse(env);
  if (!parsed.success) {
    const details = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid configuration: ${details}`);
  }
  return parsed.data;
}

/** Симулятор времени/исходов разрешён только на staging|preview (AGENTS.md §8 п.5). */
export function isSimulatorEnabled(appEnv: AppEnv): boolean {
  return appEnv === 'staging' || appEnv === 'preview';
}

/**
 * Страницы-витрины (/dev/ui) — fail-closed: открыты только при явном APP_ENV = development|staging|preview.
 * Неизвестное, пустое или отсутствующее значение (в т.ч. опечатка) — закрыто.
 */
export function isDevToolsEnabled(appEnv: string | undefined): boolean {
  return appEnv === 'development' || appEnv === 'staging' || appEnv === 'preview';
}

/** Порог переноса матча провайдером (SPEC §9 п.8), часы. */
export const POSTPONE_GRACE_HOURS = 48;

/** Переменные Auth.js (API_CONTRACT §1). Провайдер включается, только если заданы его переменные. */
export const authEnvSchema = z.object({
  AUTH_SECRET: z.string().min(16),
  AUTH_GOOGLE_ID: z.string().min(1).optional(),
  AUTH_GOOGLE_SECRET: z.string().min(1).optional(),
  AUTH_TELEGRAM_BOT_TOKEN: z.string().min(1).optional(),
  EMAIL_SERVER: z.string().min(1).optional(),
  EMAIL_FROM: z.string().min(1).optional(),
});
export type AuthEnv = z.infer<typeof authEnvSchema>;

export interface AuthProvidersConfig {
  google: boolean;
  telegram: boolean;
  email: boolean;
}

export function loadAuthEnv(env: Record<string, string | undefined> = process.env): AuthEnv {
  const clean = Object.fromEntries(
    Object.entries(env).filter(([, v]) => v !== undefined && v !== ''),
  );
  const parsed = authEnvSchema.safeParse(clean);
  if (!parsed.success) {
    const details = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid auth configuration: ${details}`);
  }
  return parsed.data;
}

export function enabledAuthProviders(a: AuthEnv): AuthProvidersConfig {
  return {
    google: Boolean(a.AUTH_GOOGLE_ID && a.AUTH_GOOGLE_SECRET),
    telegram: Boolean(a.AUTH_TELEGRAM_BOT_TOKEN),
    email: Boolean(a.EMAIL_SERVER && a.EMAIL_FROM),
  };
}

/** Срок жизни magic link, секунды (24 ч, дефолт Auth.js). */
export const MAGIC_LINK_MAX_AGE_SECONDS = 86400;

/**
 * Хранилище логотипов матчей (`POST /api/admin/uploads/logo`). Секреты — только из env.
 * Без `S3_BUCKET` файлы пишутся в локальный том `UPLOADS_DIR` и раздаются через `GET /api/uploads/logos/:name`.
 * С `S3_BUCKET` — в S3-совместимое хранилище; `S3_PUBLIC_BASE_URL` — публичный префикс URL объектов.
 */
export const storageEnvSchema = z
  .object({
    UPLOADS_DIR: z.string().min(1).default('./.uploads'),
    S3_BUCKET: z.string().min(1).optional(),
    S3_REGION: z.string().min(1).default('auto'),
    S3_ENDPOINT: z.string().url().optional(),
    S3_ACCESS_KEY_ID: z.string().min(1).optional(),
    S3_SECRET_ACCESS_KEY: z.string().min(1).optional(),
    S3_PUBLIC_BASE_URL: z.string().url().optional(),
    S3_FORCE_PATH_STYLE: z.enum(['true', 'false']).default('false'),
  })
  .superRefine((v, ctx) => {
    if (!v.S3_BUCKET) return;
    for (const k of ['S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY', 'S3_PUBLIC_BASE_URL'] as const) {
      if (!v[k])
        ctx.addIssue({ code: 'custom', path: [k], message: `${k} is required with S3_BUCKET` });
    }
  });
export type StorageEnv = z.infer<typeof storageEnvSchema>;

export function loadStorageEnv(env: Record<string, string | undefined> = process.env): StorageEnv {
  const clean = Object.fromEntries(
    Object.entries(env).filter(([, v]) => v !== undefined && v !== ''),
  );
  const parsed = storageEnvSchema.safeParse(clean);
  if (!parsed.success) {
    const details = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid storage configuration: ${details}`);
  }
  return parsed.data;
}
