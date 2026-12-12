import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { CheckCircle2, Crown, XCircle } from 'lucide-react';
import { cn } from '@/lib/utils';

const badgeVariants = cva(
  'inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-semibold',
  {
    variants: {
      variant: {
        default: 'border-transparent bg-secondary text-secondary-foreground',
        outline: 'text-foreground',
        success: 'border-success/40 bg-success/10 text-success',
        danger: 'border-destructive/40 bg-destructive/10 text-destructive',
        warning: 'border-warning/40 bg-warning/10 text-warning',
        info: 'border-info/40 bg-info/10 text-info',
        // Призы/бонусы — единственное место для gold.
        gold: 'border-gold/40 bg-gold/10 text-gold',
        winner: 'border-primary/60 bg-primary/15 text-primary shadow-glow',
      },
    },
    defaultVariants: { variant: 'default' },
  },
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>, VariantProps<typeof badgeVariants> {}

export function Badge({ className, variant, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />;
}

/** LIVE — статичный (без пульса): турнир идёт. Статус = иконка-точка + текст. */
export function LiveBadge({ label, className }: { label: string; className?: string }) {
  return (
    <Badge variant="success" className={className} data-testid="live-badge">
      <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-success" />
      {label}
    </Badge>
  );
}

export type PlayerStatus = 'ALIVE' | 'ELIMINATED' | 'WINNER';

const STATUS_CONFIG = {
  ALIVE: { variant: 'success', Icon: CheckCircle2 },
  ELIMINATED: { variant: 'danger', Icon: XCircle },
  WINNER: { variant: 'winner', Icon: Crown },
} as const;

/** Статус игрока: всегда иконка + текст (a11y). `label` — уже переведённая строка. */
export function StatusBadge({
  status,
  label,
  className,
}: {
  status: PlayerStatus;
  label: string;
  className?: string;
}) {
  const { variant, Icon } = STATUS_CONFIG[status];
  return (
    <Badge variant={variant} className={className} data-status={status}>
      <Icon aria-hidden className="h-3.5 w-3.5" />
      {label}
    </Badge>
  );
}
