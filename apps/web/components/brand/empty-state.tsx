import type { ComponentType, ReactNode } from 'react';
import { Inbox } from 'lucide-react';
import { Card } from '@/components/ui/card';

export function EmptyState({
  title,
  body,
  icon: Icon = Inbox,
  action,
}: {
  title: string;
  body?: string;
  icon?: ComponentType<{ className?: string; 'aria-hidden'?: boolean }>;
  action?: ReactNode;
}) {
  return (
    <Card className="flex flex-col items-center gap-2 p-8 text-center">
      <Icon aria-hidden className="h-8 w-8 text-muted-foreground" />
      <h3 className="text-lg font-semibold">{title}</h3>
      {body ? <p className="max-w-sm text-sm text-muted-foreground">{body}</p> : null}
      {action ? <div className="mt-2">{action}</div> : null}
    </Card>
  );
}
