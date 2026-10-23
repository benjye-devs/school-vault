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
                <th />
                <th />
              </tr>
            </thead>
            <tbody>
              {courses.map((course) => (
                <tr key={course.id}>
                  <td>
                    <Link
                      href={`/courses/${course.id}`}
                      className="font-medium text-navy hover:text-accent hover:underline"
                    >
                      {course.courseName}
                    </Link>
                  </td>
                  <td className="font-mono text-xs text-muted">{course.courseCode ?? '—'}</td>
                  <td className="whitespace-nowrap text-muted">
                    {semesterLabel(course.semester)}
                    <br />
                    <span className="text-xs">{course.academicYear}</span>
                  </td>
                  <td className="text-muted">{course.lecturerName ?? '—'}</td>
                  <td className="tabular-nums text-muted">{course.materialCount ?? 0}</td>
                  <td className="whitespace-nowrap">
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
                  <td className="whitespace-nowrap text-right">
                    <ArchiveCourseButton courseId={course.id} archived={course.status === 'archived'} />
                  </td>
                  <td className="whitespace-nowrap">
                    <DeleteCourseButton
                      courseId={course.id}
                      courseName={course.courseName}
                      materialCount={course.materialCount ?? 0}
                    />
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
