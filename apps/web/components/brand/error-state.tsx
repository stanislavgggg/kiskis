'use client';

import { AlertTriangle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';

/** Без кодов и стектрейсов — только человеческий текст и «Try again». */
export function ErrorState({
  title,
  body,
  retryLabel,
  onRetry,
}: {
  title: string;
  body?: string;
  retryLabel?: string;
  onRetry?: () => void;
}) {
  return (
    <Card
      role="alert"
      className="flex flex-col items-center gap-2 border-destructive/40 p-8 text-center"
    >
      <AlertTriangle aria-hidden className="h-8 w-8 text-destructive" />
      <h3 className="text-lg font-semibold">{title}</h3>
      {body ? <p className="max-w-sm text-sm text-muted-foreground">{body}</p> : null}
      {onRetry && retryLabel ? (
        <Button variant="outline" className="mt-2" onClick={onRetry}>
          {retryLabel}
        </Button>
      ) : null}
    </Card>
  );
}
