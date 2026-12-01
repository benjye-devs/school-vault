export default function CourseLoading() {
  return (
    <div className="space-y-8" aria-busy="true" aria-label="Loading course">
      <div className="h-4 w-56 animate-pulse rounded bg-surface-2" />
      <div className="animate-pulse space-y-3">
        <div className="h-3 w-24 rounded bg-surface-2" />
        <div className="h-8 w-72 max-w-full rounded bg-surface-2" />
        <div className="h-4 w-96 max-w-full rounded bg-surface-2" />
      </div>
      <div className="cv-card h-32 animate-pulse rounded-2xl" />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {[0, 1, 2].map((item) => (
          <div key={item} className="cv-card h-44 animate-pulse rounded-2xl" />
        ))}
      </div>
    </div>
  );
}
