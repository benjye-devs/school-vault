export default function AdminLoading() {
  return (
    <div className="space-y-8 animate-pulse">
      <div className="space-y-3">
        <div className="h-3 w-24 rounded-full bg-surface-2" />
        <div className="h-10 w-64 max-w-full rounded-xl bg-surface-2" />
        <div className="h-4 w-full max-w-2xl rounded bg-surface-2" />
      </div>

      <div className="cv-card p-4 sm:p-5">
        <div className="flex flex-wrap gap-2">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="h-10 w-24 rounded-full bg-surface-2" />
          ))}
        </div>
        <div className="mt-4 h-11 w-full rounded-xl bg-surface-2" />
      </div>

      <div className="grid gap-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="cv-card p-5 sm:p-6">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
              <div className="min-w-0 flex-1 space-y-3">
                <div className="h-5 w-56 max-w-full rounded bg-surface-2" />
                <div className="h-4 w-full max-w-xl rounded bg-surface-2" />
                <div className="h-4 w-3/4 max-w-lg rounded bg-surface-2" />
              </div>
              <div className="h-10 w-32 rounded-xl bg-surface-2" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
