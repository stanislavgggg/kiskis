import * as React from 'react';
import { cn } from '@/lib/utils';

/**
 * `relative` обязателен: иначе абсолютные потомки (sr-only в кнопках колонки Actions) берут за containing block
 * initial block, их позиция внутри прокрутки таблицы выходит за viewport и расширяет всю страницу (GGG-76).
 */
export const Table = ({ className, ...props }: React.TableHTMLAttributes<HTMLTableElement>) => (
  <div className="relative w-full min-w-0 max-w-full overflow-x-auto rounded-lg border">
    <table className={cn('w-full caption-bottom text-sm', className)} {...props} />
  </div>
);
export const TableHeader = (props: React.HTMLAttributes<HTMLTableSectionElement>) => (
  <thead className="bg-secondary/50 [&_tr]:border-b" {...props} />
);
export const TableBody = (props: React.HTMLAttributes<HTMLTableSectionElement>) => (
  <tbody className="[&_tr:last-child]:border-0" {...props} />
);
export const TableRow = ({ className, ...props }: React.HTMLAttributes<HTMLTableRowElement>) => (
  <tr
    className={cn(
      'border-b transition-colors hover:bg-accent/50 data-[state=selected]:bg-accent',
      className,
    )}
    {...props}
  />
);
export const TableHead = ({
  className,
  ...props
}: React.ThHTMLAttributes<HTMLTableCellElement>) => (
  <th
    className={cn(
      'h-11 px-3 text-left align-middle text-xs font-semibold text-muted-foreground',
      className,
    )}
    {...props}
  />
);
export const TableCell = ({
  className,
  ...props
}: React.TdHTMLAttributes<HTMLTableCellElement>) => (
  <td className={cn('px-3 py-3 align-middle', className)} {...props} />
);
