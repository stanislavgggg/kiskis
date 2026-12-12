import * as React from 'react';
import { cn } from '@/lib/utils';

/**
 * Pill — нейтральная инфо-пилюля (контекст, не статус): «Season 1 · Free to play · Real prizes».
 * Статичная: без точки-индикатора и анимации. Для статусов используйте Badge.
 */
export function Pill({ className, ...props }: React.HTMLAttributes<HTMLSpanElement>) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border border-line-strong bg-card px-3 py-1 text-sm text-muted-foreground',
        className,
      )}
      {...props}
    />
  );
}
