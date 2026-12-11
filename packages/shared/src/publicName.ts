/** Публичное имя игрока (SPEC §9 п.10): `displayName` или `Player-<первые 6 символов id>`. Email не используется. */
export function publicName(user: { id: string; displayName: string | null }): string {
  return user.displayName ?? `Player-${user.id.slice(0, 6)}`;
}
