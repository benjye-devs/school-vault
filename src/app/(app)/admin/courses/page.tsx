import type { Metadata } from 'next';
import Link from 'next/link';
import { requirePageAdmin } from '@/server/auth/guards';
import { listCatalogFilters, listCourses } from '@/server/services/catalog';
import { EmptyState, PageHeader } from '@/components/ui';
import {
  ArchiveCourseButton,
  CreateCourseForm,
  DeleteCourseButton,
} from '@/components/admin/courses-actions';
import { CourseEnrollmentManager } from '@/components/admin/course-enrollment-manager';
import { semesterLabel } from '@/lib/format';

export const metadata: Metadata = { title: 'Manage courses' };

export default async function AdminCoursesPage() {
  const actor = await requirePageAdmin();
  const [courses, filters] = await Promise.all([
    listCourses(actor, { includeArchived: true }),
    listCatalogFilters(actor),
  ]);

  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow="Administration"
        title="Courses"
        description="Create, organize, and maintain the courses that structure the ClassVault library."
        actions={<CreateCourseForm academicYears={filters.academicYears} />}
      />

      {courses.length === 0 ? (
        <EmptyState
          title="No courses yet"
          description="Create a course so that course representatives can upload material for it."
        />
      ) : (
        <div className="grid gap-4">
          {courses.map((course) => (
            <article key={course.id} className="cv-card p-5 sm:p-6">
              <div className="flex flex-col gap-4 xl:flex-row xl:items-start xl:justify-between">
                <div className="min-w-0 space-y-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <Link href={`/courses/${course.id}`} className="text-lg font-semibold text-navy hover:text-accent">
                      {course.courseName}
                    </Link>
                    <span className={`rounded-full px-2.5 py-1 text-xs font-medium ring-1 ring-inset ${course.status === 'active' ? 'bg-ok-soft text-ok ring-ok/10' : 'bg-surface-2 text-muted ring-line'}`}>
                      {course.status === 'active' ? 'Active' : 'Archived'}
                    </span>
                  </div>
                  <div className="grid gap-3 text-sm sm:grid-cols-2 xl:grid-cols-5">
                    <div><p className="text-xs font-medium uppercase tracking-wide text-faint">Code</p><p className="mt-1 font-mono text-xs text-navy">{course.courseCode ?? '—'}</p></div>
                    <div><p className="text-xs font-medium uppercase tracking-wide text-faint">Term</p><p className="mt-1 text-muted">{semesterLabel(course.semester)}</p><p className="text-xs text-faint">{course.academicYear}</p></div>
                    <div><p className="text-xs font-medium uppercase tracking-wide text-faint">Programme / Level</p><p className="mt-1 text-muted">{[course.programme, course.level].filter(Boolean).join(' / ') || '—'}</p></div>
                    <div><p className="text-xs font-medium uppercase tracking-wide text-faint">Lecturer</p><p className="mt-1 text-muted">{course.lecturerName ?? '—'}</p></div>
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
    </div>
  );
}
