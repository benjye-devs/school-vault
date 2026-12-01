export default function DashboardLoading() {
  return (
    <div className="space-y-8 pb-8" aria-busy="true" aria-label="Loading dashboard">
      <div className="h-52 animate-pulse rounded-3xl bg-navy/90" />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {[0, 1, 2, 3].map((item) => (
          <div key={item} className="cv-card h-32 animate-pulse p-5">
            <div className="h-3 w-24 rounded bg-surface-2" />
            <div className="mt-4 h-8 w-16 rounded bg-surface-2" />
            <div className="mt-5 h-3 w-32 rounded bg-surface-2" />
          </div>
        ))}
      </div>
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <div className="cv-card h-80 animate-pulse p-5" />
        <div className="cv-card h-80 animate-pulse p-5" />
      </div>
    </div>
  );
}
