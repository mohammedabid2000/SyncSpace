// Grey placeholder shaped like the content that is loading.
//
// Shown instead of a spinner so the layout does not jump when the data lands.
// aria-hidden with a "Loading" status beside it: screen readers get the state,
// not a description of grey boxes.

export function Skeleton({ className = "" }: { className?: string }) {
  return <span aria-hidden="true" className={`block animate-pulse rounded-lg bg-accent/70 ${className}`} />;
}

/** Announces a loading region once, for assistive technology. */
export function LoadingStatus({ label }: { label: string }) {
  return (
    <p role="status" aria-live="polite" className="sr-only">
      {label}
    </p>
  );
}

/** Placeholder matching one row of the public rooms list. */
export function RoomCardSkeleton() {
  return (
    <div className="rounded-2xl border border-border bg-card p-5">
      <Skeleton className="h-5 w-40" />
      <Skeleton className="mt-3 h-4 w-24" />
      <div className="mt-5 flex items-center gap-2">
        <Skeleton className="size-8 rounded-full" />
        <Skeleton className="h-4 w-20" />
      </div>
    </div>
  );
}
