export default function CourseLoading() {
  return (
    <div className="space-y-6" aria-busy="true" aria-label="Loading course">
      <div className="h-4 w-56 animate-pulse rounded bg-surface-2" />
      <div className="animate-pulse space-y-2 border-b border-line pb-5">
        <div className="h-7 w-64 max-w-full rounded bg-surface-2" />
        <div className="h-4 w-96 max-w-full rounded bg-surface-2" />
      </div>
      <div className="cv-card h-28 animate-pulse" />
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {[0, 1, 2].map((item) => (
          <div key={item} className="cv-card h-40 animate-pulse" />
        ))}
      </div>
    </div>
  );
}
