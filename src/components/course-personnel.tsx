import { GraduationCap, Users } from 'lucide-react';

/**
 * Course team information. Only fields already present in the catalogue are
 * shown: lecturer is free text, and representative names come from assignment
 * rows the viewer is allowed to read under RLS.
 */
export function CoursePersonnel({
  lecturerName,
  representativeNames,
}: {
  lecturerName: string | null;
  representativeNames: string[];
}) {
  return (
    <section className="cv-card p-4 sm:p-5" aria-labelledby="course-personnel-heading">
      <h2 id="course-personnel-heading" className="text-sm font-semibold text-navy">
        Course team
      </h2>
      <dl className="mt-3 grid gap-3 sm:grid-cols-2">
        <div className="flex items-start gap-3 rounded-md border border-line bg-surface p-3">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-accent-soft text-accent">
            <GraduationCap size={16} aria-hidden />
          </span>
          <div className="min-w-0">
            <dt className="text-xs text-faint">Lecturer</dt>
            <dd className="mt-0.5 truncate text-sm font-medium text-ink">
              {lecturerName ?? 'Not recorded'}
            </dd>
          </div>
        </div>

        <div className="flex items-start gap-3 rounded-md border border-line bg-surface p-3">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-accent-soft text-accent">
            <Users size={16} aria-hidden />
          </span>
          <div className="min-w-0">
            <dt className="text-xs text-faint">Course representative</dt>
            <dd className="mt-0.5 text-sm font-medium text-ink">
              {representativeNames.length > 0 ? (
                representativeNames.join(', ')
              ) : (
                <span className="text-muted">Not available</span>
              )}
            </dd>
          </div>
        </div>
      </dl>
    </section>
  );
}
