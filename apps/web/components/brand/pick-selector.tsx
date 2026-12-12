'use client';

import { useId } from 'react';
import { cn } from '@/lib/utils';

export type Pick = '1' | 'X' | '2';

export interface PickSelectorProps {
  value: Pick | null;
  onChange: (value: Pick) => void;
  /** false для баскетбола — кнопка X не рендерится (2 колонки вместо 3). */
  allowDraw: boolean;
  /** Переведённые подписи (ключи predict.home / predict.draw / predict.away). */
  labels: { home: string; draw: string; away: string };
  /** Переведённая подпись группы (predict.pickLabel). */
  groupLabel: string;
  disabled?: boolean;
  className?: string;
}

/** radiogroup 1/X/2: нативные radio (стрелки работают из коробки), выбранный — lime + glow. */
export function PickSelector({
  value,
  onChange,
  allowDraw,
  labels,
  groupLabel,
  disabled,
  className,
}: PickSelectorProps) {
  const name = useId();
  const options: { id: Pick; label: string }[] = [
    { id: '1', label: labels.home },
    ...(allowDraw ? [{ id: 'X' as const, label: labels.draw }] : []),
    { id: '2', label: labels.away },
  ];
  return (
    <div
      role="radiogroup"
      aria-label={groupLabel}
      className={cn('grid gap-2', allowDraw ? 'grid-cols-3' : 'grid-cols-2', className)}
    >
      {options.map((o) => {
        const selected = value === o.id;
        return (
          <label
            key={o.id}
            className={cn(
              'relative flex min-h-14 cursor-pointer flex-col items-center justify-center rounded-lg border bg-card px-2 py-2 text-center transition-colors focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2 focus-within:ring-offset-background',
              selected ? 'border-primary text-primary shadow-glow' : 'border-input hover:bg-accent',
              disabled && 'cursor-not-allowed opacity-50',
            )}
          >
            <input
              type="radio"
              name={name}
              value={o.id}
              checked={selected}
              disabled={disabled}
              onChange={() => onChange(o.id)}
              className="sr-only"
            />
            <span className="text-lg font-bold tabular-nums">{o.id}</span>
            <span className="text-xs text-muted-foreground">{o.label}</span>
          </label>
        );
      })}
    </div>
  );
}
