export default function NotificationsLoading() {
  return (
    <div className="space-y-5" aria-busy="true" aria-label="Loading notifications">
      <div className="h-8 w-48 animate-pulse rounded bg-surface-2" />
      <div className="flex flex-wrap gap-2">
        <div className="h-8 w-20 animate-pulse rounded-md bg-surface-2" />
        <div className="h-8 w-24 animate-pulse rounded-md bg-surface-2" />
        <div className="ml-auto h-8 w-56 animate-pulse rounded-md bg-surface-2" />
      </div>
      <div className="space-y-2">
        {[0, 1, 2, 3].map((item) => (
          <div key={item} className="cv-card flex animate-pulse gap-3 p-4">
            <div className="h-8 w-8 shrink-0 rounded-lg bg-surface-2" />
            <div className="min-w-0 flex-1 space-y-2">
              <div className="h-3 w-1/3 rounded bg-surface-2" />
              <div className="h-3 w-2/3 rounded bg-surface-2" />
              <div className="h-3 w-1/4 rounded bg-surface-2" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
