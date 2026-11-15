import type { Metadata } from 'next';
import Link from 'next/link';
import { requirePageAdmin } from '@/server/auth/guards';
import { listCourses } from '@/server/services/catalog';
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
  const courses = await listCourses(actor, { includeArchived: true });

  return (
    <div className="space-y-6">
      <PageHeader
        title="Manage courses"
        description="Create the courses students browse, and archive the ones that are no longer current."
        actions={<CreateCourseForm />}
      />

      {courses.length === 0 ? (
        <EmptyState
          title="No courses yet"
          description="Create a course so that course representatives can upload material for it."
        />
      ) : (
        <div className="cv-card overflow-x-auto">
          <table className="cv-table">
            <thead>
              <tr>
                <th>Course</th>
                <th>Code</th>
                <th>Term</th>
                <th>Lecturer</th>
                <th>Material</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {courses.map((course) => (
                <tr key={course.id}>
                  <td data-label="Course">
                    <Link
                      href={`/courses/${course.id}`}
                      className="font-medium text-navy hover:text-accent hover:underline"
                    >
                      {course.courseName}
                    </Link>
                  </td>
                  <td data-label="Code" className="font-mono text-xs text-muted">
                    {course.courseCode ?? '—'}
                  </td>
                  <td data-label="Term" className="whitespace-nowrap text-muted">
                    {semesterLabel(course.semester)}
                    <br />
                    <span className="text-xs">{course.academicYear}</span>
                  </td>
                  <td data-label="Lecturer" className="text-muted">
                    {course.lecturerName ?? '—'}
                  </td>
                  <td data-label="Material" className="tabular-nums text-muted">
                    {course.materialCount ?? 0}
                  </td>
                  <td data-label="Status" className="whitespace-nowrap">
                    <span
                      className={
                        course.status === 'active'
                          ? 'text-ok'
                          : 'text-xs text-faint uppercase tracking-wide'
                      }
                    >
                      {course.status}
                    </span>
                  </td>
                  <td data-label="Actions" className="whitespace-nowrap">
                    <div className="flex flex-wrap items-center gap-2 sm:justify-end">
                      {course.status === 'active' ? (
                        <CourseEnrollmentManager
                          courseId={course.id}
                          courseName={course.courseName}
                        />
                      ) : null}
                      <ArchiveCourseButton
                        courseId={course.id}
                        archived={course.status === 'archived'}
                      />
                      <DeleteCourseButton
                        courseId={course.id}
                        courseName={course.courseName}
                        materialCount={course.materialCount ?? 0}
                      />
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
