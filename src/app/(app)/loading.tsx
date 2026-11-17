export default function Loading() {
  return (
    <div className="space-y-6" aria-busy="true" aria-label="Loading page">
      <div className="h-8 w-52 animate-pulse rounded-lg bg-surface-2" />
      <div className="grid animate-pulse gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {[0, 1, 2, 3].map((item) => (
          <div key={item} className="cv-card h-28 p-4">
            <div className="h-3 w-2/3 rounded bg-surface-2" />
            <div className="mt-4 h-7 w-1/2 rounded bg-surface-2" />
          </div>
        ))}
      </div>
      <div className="cv-card animate-pulse space-y-3 p-5">
        <div className="h-4 w-1/3 rounded bg-surface-2" />
        <div className="h-24 rounded bg-surface-2" />
      </div>
    </div>
  );
}
