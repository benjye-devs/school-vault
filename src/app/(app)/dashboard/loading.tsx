export default function DashboardLoading() {
  return (
    <div className="space-y-9 pb-10" aria-busy="true" aria-label="Loading dashboard">
      <div className="h-48 animate-pulse rounded-2xl bg-[var(--color-navy)]/90" />
      <div className="grid animate-pulse gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {[0, 1, 2, 3, 4, 5].map((item) => (
          <div key={item} className="cv-card h-28 p-5">
            <div className="h-3 w-2/3 rounded bg-surface-2" />
            <div className="mt-4 h-7 w-1/2 rounded bg-surface-2" />
          </div>
        ))}
      </div>
      <div className="cv-card animate-pulse p-5">
        <div className="h-4 w-40 rounded bg-surface-2" />
        <div className="mt-5 h-52 rounded bg-surface-2" />
      </div>
    </div>
  );
}
