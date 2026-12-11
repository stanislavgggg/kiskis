import { cn } from '@/lib/utils';

export interface CountdownProps {
  /** Дедлайн приёма (ISO-строка, Date или epoch ms). */
  lockAt: string | Date | number;
  /** «Сейчас» (серверное время со смещением) — компонент собственных часов не имеет. */
  now: string | Date | number;
  /** Переведённая строка для закрытого состояния (predict.deadlinePassed). */
  lockedLabel: string;
  className?: string;
}

const ms = (v: string | Date | number) => new Date(v).getTime();

export function formatRemaining(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const p = (n: number) => String(n).padStart(2, '0');
  if (d > 0) return `${d}d ${p(h)}:${p(m)}:${p(sec)}`;
  return `${p(h)}:${p(m)}:${p(sec)}`;
}

/** Чистое отображение: >1h muted, <1h warning, <5m danger + pulse, иначе locked. */
export function Countdown({ lockAt, now, lockedLabel, className }: CountdownProps) {
  const remaining = (ms(lockAt) - ms(now)) / 1000;
  const locked = remaining <= 0;
  const tone = locked
    ? 'text-muted-foreground'
    : remaining < 300
      ? 'text-destructive animate-pulse-lock'
      : remaining < 3600
        ? 'text-warning'
        : 'text-muted-foreground';
  return (
    <span
      role="timer"
      aria-live="off"
      data-state={locked ? 'locked' : 'open'}
      className={cn('font-mono text-sm tabular-nums', tone, className)}
    >
      {locked ? lockedLabel : formatRemaining(remaining)}
    </span>
  );
}
