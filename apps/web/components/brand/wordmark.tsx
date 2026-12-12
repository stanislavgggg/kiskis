import { cn } from '@/lib/utils';

/** Вордмарк: «Last» белым + «Pick» лаймом, значок-мишень (кольцо + точка — круглые элементы допустимы при radius 0). */
export function Wordmark({ name = 'LastPick', className }: { name?: string; className?: string }) {
  const idx = name.indexOf('Pick');
  const head = idx > 0 ? name.slice(0, idx) : name;
  const tail = idx > 0 ? name.slice(idx) : '';
  return (
    <span
      className={cn('inline-flex items-center gap-2 text-xl font-bold tracking-tight', className)}
    >
      <span
        aria-hidden
        className="inline-flex h-5 w-5 items-center justify-center rounded-full border-2 border-primary"
      >
        <span className="h-2 w-2 rounded-full bg-primary" />
      </span>
      <span>
        {head}
        <span className="text-primary">{tail}</span>
      </span>
    </span>
  );
}
