import NextAuth, { type NextAuthConfig } from 'next-auth';
import Google from 'next-auth/providers/google';
import Nodemailer from 'next-auth/providers/nodemailer';
import Credentials from 'next-auth/providers/credentials';
import { cookies } from 'next/headers';
import { PrismaAdapter } from '@auth/prisma-adapter';
import { getPrisma } from '@kiskis/db';
import {
  MAGIC_LINK_MAX_AGE_SECONDS,
  enabledAuthProviders,
  loadAuthEnv,
  verifyTelegramLogin,
} from '@kiskis/shared';
import { getDeps } from '../deps';
import { attachRegistration, TRACKING_COOKIE_CODE } from '../services/tracking';
import { isSignInAllowed } from './google-link';
import { findOrCreateTelegramUser } from './telegram-user';

async function trackingCodeFromCookie(): Promise<string | null> {
  try {
    return (await cookies()).get(TRACKING_COOKIE_CODE)?.value ?? null;
  } catch {
    return null; // вне контекста запроса
  }
}

/** Конфиг Auth.js v5 (API_CONTRACT §1): JWT-сессия, провайдеры включаются по env, `role`/`isBanned` — только из БД. */
function buildConfig(): NextAuthConfig {
  const env = loadAuthEnv();
  const enabled = enabledAuthProviders(env);
  const db = getPrisma();
  const base = PrismaAdapter(db);

  const providers: NextAuthConfig['providers'] = [];
  if (enabled.email) {
    providers.push(
      Nodemailer({
        server: env.EMAIL_SERVER,
        from: env.EMAIL_FROM,
        maxAge: MAGIC_LINK_MAX_AGE_SECONDS,
      }),
    );
  }
  if (enabled.google) {
    // Автосвязывание по email — только для Google и только с email_verified (см. isSignInAllowed в signIn-callback).
    providers.push(
      Google({
        clientId: env.AUTH_GOOGLE_ID,
        clientSecret: env.AUTH_GOOGLE_SECRET,
        allowDangerousEmailAccountLinking: true,
      }),
    );
  }
  if (enabled.telegram) {
    providers.push(
      Credentials({
        id: 'telegram',
        name: 'Telegram',
        credentials: {},
        authorize: async (raw) => {
          const deps = await getDeps();
          const r = verifyTelegramLogin(raw, env.AUTH_TELEGRAM_BOT_TOKEN!, deps.clock);
          if (!r.ok) return null; // неверная подпись / устаревшие данные — вход отклонён
          const u = await findOrCreateTelegramUser(deps, r.data.id, await trackingCodeFromCookie());
          return { id: u.id };
        },
      }),
    );
  }

  return {
    secret: env.AUTH_SECRET,
    trustHost: true,
    session: { strategy: 'jwt' },
    pages: { signIn: '/signin', error: '/signin' },
    providers,
    adapter: {
      ...base,
      // Регистрация любым провайдером: привязка трекинг-кода из cookie (ровно один раз на пользователя).
      createUser: async (data) => {
        const user = await base.createUser!(data);
        await attachRegistration(await getDeps(), user.id, await trackingCodeFromCookie());
        return user;
      },
    },
    callbacks: {
      signIn: async ({ account, profile }) => isSignInAllowed({ account, profile }),
      // В токене — только userId (sub); role/isBanned читаются из БД на каждом запросе.
      jwt: async ({ token, user }) => {
        if (user?.id) token.sub = user.id;
        return { sub: token.sub };
      },
      session: async ({ session, token }) => {
        if (token.sub) session.user.id = token.sub;
        return session;
      },
    },
  };
}

export const { handlers, auth, signIn, signOut } = NextAuth(() => buildConfig());
