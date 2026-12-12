import * as React from 'react';
import { cn } from '@/lib/utils';

/**
 * Сетка линий Olympiq: контент лежит в ячейках, разделённых линиями 1px (`--line` #3B3B3B).
 * Без теней, скруглений и вложенных карточек. Лаймовые квадраты на пересечениях НЕ рисуем
 * (декор без функции — решение в docs/DESIGN.md §12).
 *
 * `LineGrid` — внешняя рамка (border-t/l), `GridCell` — ячейка (border-r/b): рамка замыкается без двойных линий.
 * Колонки задаются классами (`grid-cols-1 md:grid-cols-3`); для одноколоночной раскладки достаточно `flex flex-col`.
 */
export const LineGrid = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div ref={ref} className={cn('grid border-l border-t', className)} {...props} />
  ),
);
LineGrid.displayName = 'LineGrid';

export const GridCell = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div ref={ref} className={cn('min-w-0 border-b border-r p-5 md:p-8', className)} {...props} />
  ),
);
GridCell.displayName = 'GridCell';

/** Тонкая строка списка внутри сетки (турнир, место в рейтинге): ячейки в ряд, hover — олив. */
export const GridRow = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div
      ref={ref}
      className={cn(
        'flex min-w-0 flex-col border-b border-r md:flex-row md:items-stretch',
        className,
      )}
      {...props}
    />
  ),
);
GridRow.displayName = 'GridRow';

/** Служебная метка реальных данных (дата, вид спорта, статус): uppercase 14/600, tracking 2.8px. */
export function DataLabel({ className, ...props }: React.HTMLAttributes<HTMLSpanElement>) {
  return <span className={cn('label-data text-primary', className)} {...props} />;
}
