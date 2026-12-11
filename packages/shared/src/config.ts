import { z } from 'zod';

export const APP_ENVS = ['development', 'staging', 'preview', 'production'] as const;
export type AppEnv = (typeof APP_ENVS)[number];

export const configSchema = z.object({
  APP_ENV: z.enum(APP_ENVS),
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().min(1),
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
