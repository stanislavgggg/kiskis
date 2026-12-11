import { Skeleton } from '@/components/ui/skeleton';

export function ListSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div data-testid="loading" aria-busy="true" className="flex flex-col gap-3">
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} className="h-28 w-full" />
      ))}
    </div>
  );
}
