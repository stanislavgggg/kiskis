/**
 * Привязка Google к существующему User по email (GGG-81): bootstrap-админ создаётся заранее без Account.
 * Включено `allowDangerousEmailAccountLinking` только для Google, поэтому вход Google разрешаем
 * лишь для подтверждённого адреса (`email_verified === true`) — иначе захват аккаунта через чужой email.
 * Auth.js вызывает callback `signIn` ДО привязки/создания пользователя.
 */
export function isSignInAllowed(params: {
  account?: { provider?: string } | null;
  profile?: { email_verified?: unknown } | null;
}): boolean {
  if (params.account?.provider !== 'google') return true;
  return params.profile?.email_verified === true;
}
