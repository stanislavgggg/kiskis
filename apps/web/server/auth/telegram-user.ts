import { isUniqueViolation, type ServiceDeps } from '../services/common';
import { attachRegistration } from '../services/tracking';

/**
 * Telegram Login: найти/создать `Account { type: "credentials", provider: "telegram" }` и его `User` (без email).
 * Имя/фото Telegram не сохраняются (API_CONTRACT §1). Привязка трекинг-кода — только для нового пользователя.
 */
export async function findOrCreateTelegramUser(
  deps: ServiceDeps,
  telegramId: string,
  trackingCode: string | null,
): Promise<{ id: string; created: boolean }> {
  const where = {
    provider_providerAccountId: { provider: 'telegram', providerAccountId: telegramId },
  };
  const found = await deps.db.account.findUnique({ where, select: { userId: true } });
  if (found) return { id: found.userId, created: false };
  try {
    const user = await deps.db.user.create({
      data: {
        accounts: {
          create: { type: 'credentials', provider: 'telegram', providerAccountId: telegramId },
        },
      },
    });
    await attachRegistration(deps, user.id, trackingCode);
    return { id: user.id, created: true };
  } catch (e) {
    // Параллельный первый вход: аккаунт уже создан соседним запросом.
    if (isUniqueViolation(e)) {
      const again = await deps.db.account.findUniqueOrThrow({ where, select: { userId: true } });
      return { id: again.userId, created: false };
    }
    throw e;
  }
}
