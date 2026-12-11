import { z } from 'zod';

export const APP_ENVS = ['development', 'staging', 'preview', 'production'] as const;
export type AppEnv = (typeof APP_ENVS)[number];

export const configSchema = z.object({
  APP_ENV: z.enum(APP_ENVS),
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().min(1),
  /** Ключ API-Sports (только env, в репо не хранится). Не нужен на staging/preview (fake-провайдер). */
  API_SPORTS_KEY: z.string().min(1).optional(),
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
