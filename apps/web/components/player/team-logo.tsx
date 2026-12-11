/** Логотип команды; при отсутствии — инициал-заглушка. alt = название команды. */
export function TeamLogo({ name, url }: { name: string; url: string | null }) {
  if (url) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- произвольные внешние URL из админки
      <img
        src={url}
        alt={name}
        width={28}
        height={28}
        loading="lazy"
        data-testid="team-logo"
        className="h-7 w-7 shrink-0 rounded-full bg-muted object-contain"
      />
    );
  }
  return (
    <span
      aria-hidden
      data-testid="team-logo-fallback"
      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold text-muted-foreground"
    >
      {name.trim().charAt(0).toUpperCase()}
    </span>
  );
}
