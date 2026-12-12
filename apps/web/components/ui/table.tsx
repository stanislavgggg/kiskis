import * as React from 'react';
import { cn } from '@/lib/utils';

/**
 * `relative` обязателен: иначе абсолютные потомки (sr-only в кнопках колонки Actions) берут за containing block
 * initial block, их позиция внутри прокрутки таблицы выходит за viewport и расширяет всю страницу (GGG-76).
 */
export const Table = ({ className, ...props }: React.TableHTMLAttributes<HTMLTableElement>) => (
  <div className="relative w-full min-w-0 max-w-full overflow-x-auto border">
    <table className={cn('w-full caption-bottom text-sm', className)} {...props} />
  </div>
);
export const TableHeader = (props: React.HTMLAttributes<HTMLTableSectionElement>) => (
  <thead className="bg-background [&_tr]:border-b" {...props} />
);
export const TableBody = (props: React.HTMLAttributes<HTMLTableSectionElement>) => (
  <tbody className="[&_tr:last-child]:border-0" {...props} />
);
export const TableRow = ({ className, ...props }: React.HTMLAttributes<HTMLTableRowElement>) => (
  <tr
    className={cn(
      'border-b transition-colors hover:bg-olive/60 data-[state=selected]:bg-olive',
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
      'h-12 border-r px-3 text-left align-middle text-sm font-semibold text-primary last:border-r-0',
      className,
    )}
    {...props}
  />
);
export const TableCell = ({
  className,
  ...props
}: React.TdHTMLAttributes<HTMLTableCellElement>) => (
  <td
    className={cn('border-r px-3 py-3 align-middle tabular-nums last:border-r-0', className)}
    {...props}
  />
);
