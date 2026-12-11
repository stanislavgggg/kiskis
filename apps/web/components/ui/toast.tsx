'use client';

import { Toaster as Sonner, toast } from 'sonner';

/** Toast на базе sonner (как в shadcn/ui). z-index 70 — выше модалок. */
export function Toaster() {
  return (
    <Sonner
      theme="dark"
      position="top-center"
      style={{ zIndex: 70 }}
      toastOptions={{
        classNames: {
          toast: 'border border-border bg-card text-card-foreground shadow-lg rounded-lg',
          description: 'text-muted-foreground',
        },
      }}
    />
  );
}

export { toast };
