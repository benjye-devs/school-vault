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
    <section className="cv-card p-5 sm:p-6" aria-labelledby="course-personnel-heading">
      <div className="max-w-2xl">
        <h2 id="course-personnel-heading" className="text-base font-semibold text-navy">Course team</h2>
        <p className="mt-1 text-sm text-muted">Key people responsible for this course and its materials.</p>
      </div>
      <dl className="mt-5 grid gap-4 sm:grid-cols-2">
        <div className="flex items-start gap-3 rounded-2xl border border-line bg-surface-2/20 p-4">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent">
            <GraduationCap size={18} aria-hidden />
          </span>
          <div className="min-w-0">
            <dt className="text-xs font-medium uppercase tracking-wide text-faint">Lecturer</dt>
            <dd className="mt-1 text-sm font-medium text-navy break-words">{lecturerName ?? 'Not recorded'}</dd>
          </div>
        </div>

        <div className="flex items-start gap-3 rounded-2xl border border-line bg-surface-2/20 p-4">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent">
            <Users size={18} aria-hidden />
          </span>
          <div className="min-w-0">
            <dt className="text-xs font-medium uppercase tracking-wide text-faint">Course representatives</dt>
            <dd className="mt-1 text-sm font-medium text-navy break-words">
              {representativeNames.length > 0 ? representativeNames.join(', ') : <span className="text-muted">Not available</span>}
            </dd>
          </div>
        </div>
      </dl>
    </section>
  );
}
