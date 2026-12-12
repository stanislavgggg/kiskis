import * as React from 'react';
import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

export const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-none border border-transparent text-base font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:pointer-events-none disabled:opacity-50',
  {
    variants: {
      variant: {
        // Основная (Olympiq): лайм + тёмный текст, hover — #95D000.
        default: 'bg-primary text-primary-foreground hover:bg-primary-hover',
        // Вторичная (Olympiq): тёмная заливка, рамка 1px лайм, белый текст; hover — тёмно-оливковый.
        secondary: 'border-primary bg-background text-foreground hover:bg-olive',
        // Нейтральная: рамка линии сетки (для плотных админ-таблиц).
        outline: 'border-line bg-transparent text-foreground hover:border-primary hover:bg-olive',
        ghost: 'hover:bg-olive hover:text-foreground',
        destructive: 'bg-destructive text-destructive-foreground hover:bg-destructive/85',
        link: 'text-primary underline-offset-4 hover:underline',
      },
      size: {
        // Olympiq: padding ~14px 30px, высота ~46px, 18/600; на mobile плотнее.
        default: 'min-h-button px-5 py-3 sm:px-[30px] sm:py-[14px] sm:text-lg',
        sm: 'min-h-touch px-4 py-2 text-sm',
        lg: 'min-h-14 px-6 py-3 text-lg sm:px-10',
        icon: 'h-11 w-11',
      },
    },
    defaultVariants: { variant: 'default', size: 'default' },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : 'button';
    return (
      <Comp ref={ref} className={cn(buttonVariants({ variant, size }), className)} {...props} />
    );
  },
);
Button.displayName = 'Button';
