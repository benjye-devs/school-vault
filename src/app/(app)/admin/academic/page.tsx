import type { Metadata } from 'next';
import Link from 'next/link';
import { requirePageAdmin } from '@/server/auth/guards';
import { listCatalogFilters, listCourses } from '@/server/services/catalog';
import { listCourseRepresentatives } from '@/server/services/admin';
import { EmptyState, PageHeader, StatTile } from '@/components/ui';
import { ArchiveCourseButton, CreateCourseForm, DeleteCourseButton } from '@/components/admin/courses-actions';
import { CourseEnrollmentManager } from '@/components/admin/course-enrollment-manager';
import { AssignRepresentativeForm, RevokeAssignmentButton } from '@/components/admin/representatives-actions';
import { listProfiles } from '@/server/services/admin';
import { formatDate, semesterLabel } from '@/lib/format';

export const metadata: Metadata = { title: 'Academic Management' };

export default async function AdminAcademicPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const actor = await requirePageAdmin();
  const sp = await searchParams;
  const repSearch = sp.repQ?.trim() || '';
  const [courses, filters, reps, repCandidates] = await Promise.all([
    listCourses(actor, { includeArchived: true }),
    listCatalogFilters(actor),
    listCourseRepresentatives(actor),
    repSearch.length >= 2 ? listProfiles(actor, { q: repSearch, pageSize: 25 }) : Promise.resolve({ items: [], total: 0, page: 1, pageSize: 25, pageCount: 1 }),
  ]);
  const active = courses.filter((c) => c.status === 'active');
  const activeReps = reps.filter((r) => !r.revokedAt);

  return (
    <div className="space-y-8">
      <PageHeader eyebrow="Administration" title="Academic Management" description="Manage courses, representative assignments, and enrollment. Existing attendance/course behavior is preserved." actions={<CreateCourseForm academicYears={filters.academicYears} />} />

      <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label="Active courses" value={active.length} />
        <StatTile label="Total courses" value={courses.length} />
        <StatTile label="Active reps" value={activeReps.length} />
        <StatTile label="Academic years" value={filters.academicYears.length} />
      </section>

      <section className="space-y-4">
        <div><h2 className="text-base font-semibold text-navy">Courses</h2><p className="mt-1 text-sm text-muted">Create, archive, and manage course enrollment. Deletions require confirmation and are audited.</p></div>
        {courses.length === 0 ? <EmptyState title="No courses yet" description="Create a course to get started." /> : (
          <div className="grid gap-4">
            {courses.map((course) => (
              <article key={course.id} className="cv-card p-5 sm:p-6">
                <div className="flex flex-col gap-4 xl:flex-row xl:items-start xl:justify-between">
                  <div className="min-w-0 space-y-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <Link href={`/courses/${course.id}`} className="text-lg font-semibold text-navy hover:text-accent">{course.courseName}</Link>
                      <span className={`rounded-full px-2.5 py-1 text-xs font-medium ring-1 ring-inset ${course.status === 'active' ? 'bg-ok-soft text-ok ring-ok/10' : 'bg-surface-2 text-muted ring-line'}`}>{course.status === 'active' ? 'Active' : 'Archived'}</span>
                    </div>
                    <div className="grid gap-3 text-sm sm:grid-cols-2 xl:grid-cols-4">
                      <div><p className="text-xs font-medium uppercase tracking-wide text-faint">Code</p><p className="mt-1 font-mono text-xs text-navy">{course.courseCode ?? '?'}</p></div>
                      <div><p className="text-xs font-medium uppercase tracking-wide text-faint">Term</p><p className="mt-1 text-muted">{semesterLabel(course.semester)}</p><p className="text-xs text-faint">{course.academicYear}</p></div>
                      <div><p className="text-xs font-medium uppercase tracking-wide text-faint">Lecturer</p><p className="mt-1 text-muted">{course.lecturerName ?? '?'}</p></div>
                      <div><p className="text-xs font-medium uppercase tracking-wide text-faint">Materials</p><p className="mt-1 text-muted">{course.materialCount ?? 0}</p></div>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 xl:justify-end">
                    {course.status === 'active' ? <CourseEnrollmentManager courseId={course.id} courseName={course.courseName} /> : null}
                    <ArchiveCourseButton courseId={course.id} archived={course.status === 'archived'} />
                    <DeleteCourseButton courseId={course.id} courseName={course.courseName} materialCount={course.materialCount ?? 0} />
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      <section className="space-y-4">
        <div><h2 className="text-base font-semibold text-navy">Representative assignments</h2><p className="mt-1 text-sm text-muted">Course rep permissions are enforced server-side and revocation takes effect immediately.</p></div>
        <form method="get" action="/admin/academic" className="cv-card p-4 flex flex-col gap-3 sm:flex-row sm:items-end">
          <div className="min-w-0 flex-1">
            <label className="cv-label" htmlFor="repQ">Find student to appoint</label>
            <input id="repQ" name="repQ" defaultValue={repSearch} className="cv-input" placeholder="Search name or index number (min 2 chars)" />
          </div>
          <button type="submit" className="cv-btn cv-btn-secondary">Search</button>
        </form>
        <p className="text-xs text-faint">Search returns up to 25 matching accounts. This avoids loading all users into the page.</p>
        <AssignRepresentativeForm students={repCandidates.items.map((p) => ({ id: p.id, indexNumber: p.indexNumber, displayName: p.displayName, role: p.role }))} courses={active.map((c) => ({ id: c.id, courseName: c.courseName, courseCode: c.courseCode }))} />
        {activeReps.length === 0 ? <EmptyState title="No active representatives" description="Assign a representative above." /> : (
          <div className="grid gap-4">
            {activeReps.map((assignment) => (
              <article key={assignment.id} className="cv-card p-5">
                <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0 space-y-1">
                    <p className="font-medium text-navy">{assignment.displayName ?? 'Unnamed'} <span className="font-mono text-xs text-faint">{assignment.indexNumber}</span></p>
                    <p className="text-sm text-muted">{assignment.courseName}{assignment.courseCode ? ` (${assignment.courseCode})` : ''}</p>
                    <p className="text-xs text-faint">Assigned {formatDate(assignment.assignedAt)}</p>
                  </div>
                  <RevokeAssignmentButton assignmentId={assignment.id} />
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      <section className="cv-card p-5 sm:p-6">
        <h2 className="text-base font-semibold text-navy">Data model notes</h2>
        <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-muted">
          <li>Academic years/semesters are managed through courses (current schema has no separate academic calendar table).</li>
          <li>Course enrollment uses existing enrollment records; no silent overwrites.</li>
          <li>Class timetable and personal timetable features remain available in their existing user areas.</li>
        </ul>
      </section>
    </div>
  );
}
