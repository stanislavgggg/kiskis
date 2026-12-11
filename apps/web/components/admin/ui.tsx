'use client';

import { useId, type ReactNode, type SelectHTMLAttributes } from 'react';
import { useTranslations } from 'next-intl';
import {
  AlertTriangle,
  CheckCircle2,
  CircleDot,
  Clock,
  Loader2,
  XCircle,
  type LucideIcon,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { ErrorState } from '@/components/brand/error-state';
import { EmptyState } from '@/components/brand/empty-state';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import { useErrorText } from './use-error-text';
import type { AdminApiError } from '@/lib/admin/api';

export function PageHeader({
  title,
  actions,
  testId,
}: {
  title: string;
  actions?: ReactNode;
  testId?: string;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h1 className="text-3xl font-extrabold" data-testid={testId}>
        {title}
      </h1>
      {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
    </div>
  );
}

/** Подпись + поле + inline-ошибка (a11y: label, aria-describedby ставит вызывающий через `id`). */
export function Field({
  label,
  error,
  hint,
  children,
  className,
}: {
  label: string;
  error?: string | null;
  hint?: string;
  children: (p: { id: string; 'aria-invalid': boolean; 'aria-describedby'?: string }) => ReactNode;
  className?: string;
}) {
  const id = useId();
  const descId = error || hint ? `${id}-d` : undefined;
  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      <label htmlFor={id} className="text-sm font-semibold">
        {label}
      </label>
      {children({ id, 'aria-invalid': Boolean(error), 'aria-describedby': descId })}
      {error ? (
        <p id={descId} className="text-xs text-destructive" role="alert">
          {error}
        </p>
      ) : hint ? (
        <p id={descId} className="text-xs text-muted-foreground">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

export function Select({ className, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      className={cn(
        'flex min-h-touch w-full rounded-lg border border-input bg-card px-3 py-2 text-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50',
        className,
      )}
      {...props}
    />
  );
}

export function ListSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div aria-busy className="flex flex-col gap-2">
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} className="h-12 w-full" />
      ))}
    </div>
  );
}

/** Состояния списка: loading → skeleton, error → ErrorState + retry, empty → EmptyState. */
export function ListState({
  loading,
  error,
  empty,
  emptyTitle,
  emptyBody,
  onRetry,
  children,
  testId,
}: {
  loading: boolean;
  error: AdminApiError | null;
  empty: boolean;
  emptyTitle: string;
  emptyBody?: string;
  onRetry: () => void;
  children: ReactNode;
  testId?: string;
}) {
  const t = useTranslations('common');
  const errText = useErrorText();
  if (error)
    return (
      <div data-testid={testId ? `${testId}-error` : undefined}>
        <ErrorState title={errText(error)} retryLabel={t('retry')} onRetry={onRetry} />
      </div>
    );
  if (loading && empty) return <ListSkeleton />;
  if (empty)
    return (
      <div data-testid={testId ? `${testId}-empty` : undefined}>
        <EmptyState title={emptyTitle} body={emptyBody} />
      </div>
    );
  return <>{children}</>;
}

export function LoadMore({
  hasMore,
  loading,
  onClick,
  testId,
}: {
  hasMore: boolean;
  loading: boolean;
  onClick: () => void;
  testId?: string;
}) {
  const t = useTranslations('admin.common');
  if (!hasMore) return null;
  return (
    <div className="flex justify-center">
      <Button
        variant="outline"
        onClick={onClick}
        disabled={loading}
        data-testid={testId ?? 'load-more'}
      >
        {loading ? <Loader2 aria-hidden className="h-4 w-4 animate-spin" /> : null}
        {t('loadMore')}
      </Button>
    </div>
  );
}

/** Подтверждение необратимых/опасных действий (ban, mark PAID, cancel, delete). */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  body,
  confirmLabel,
  destructive,
  busy,
  error,
  onConfirm,
  testId,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  title: string;
  body: string;
  confirmLabel: string;
  destructive?: boolean;
  busy?: boolean;
  error?: string | null;
  onConfirm: () => void;
  testId: string;
}) {
  const t = useTranslations('common');
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent closeLabel={t('close')} data-testid={testId}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{body}</DialogDescription>
        </DialogHeader>
        {error ? (
          <p role="alert" className="text-sm text-destructive" data-testid={`${testId}-error`}>
            {error}
          </p>
        ) : null}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
            {t('cancel')}
          </Button>
          <Button
            variant={destructive ? 'destructive' : 'default'}
            onClick={onConfirm}
            disabled={busy}
            data-testid={`${testId}-confirm`}
          >
            {busy ? <Loader2 aria-hidden className="h-4 w-4 animate-spin" /> : null}
            {confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function useStatusLabels() {
  return useTranslations('status');
}

const PILL: Record<
  string,
  { variant: 'success' | 'danger' | 'warning' | 'info' | 'default'; Icon: LucideIcon }
> = {
  DRAFT: { variant: 'default', Icon: CircleDot },
  OPEN: { variant: 'info', Icon: CircleDot },
  RUNNING: { variant: 'success', Icon: CheckCircle2 },
  FINISHED: { variant: 'default', Icon: CheckCircle2 },
  PENDING: { variant: 'warning', Icon: Clock },
  LOCKED: { variant: 'warning', Icon: Clock },
  SETTLED: { variant: 'success', Icon: CheckCircle2 },
  SCHEDULED: { variant: 'default', Icon: Clock },
  LIVE: { variant: 'info', Icon: CircleDot },
  CANCELLED: { variant: 'danger', Icon: XCircle },
  PAID: { variant: 'success', Icon: CheckCircle2 },
  BANNED: { variant: 'danger', Icon: XCircle },
  MULTI: { variant: 'warning', Icon: AlertTriangle },
};

/** Статус: всегда иконка + текст (a11y), цвет — дополнительный. Ключ перевода — `status.<lower>`. */
export function StatusPill({ status, testId }: { status: string; testId?: string }) {
  const t = useTranslations('status');
  const cfg = PILL[status] ?? { variant: 'default' as const, Icon: CircleDot };
  return (
    <Badge variant={cfg.variant} data-testid={testId} data-status={status}>
      <cfg.Icon aria-hidden className="h-3.5 w-3.5" />
      {t(status.toLowerCase())}
    </Badge>
  );
}
