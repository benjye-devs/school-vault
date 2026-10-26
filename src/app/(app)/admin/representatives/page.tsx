import type { Metadata } from 'next';
import { requirePageAdmin } from '@/server/auth/guards';
import { listCourseRepresentatives, listProfiles } from '@/server/services/admin';
import { listCourses } from '@/server/services/catalog';
import { EmptyState, PageHeader } from '@/components/ui';
import {
  AssignRepresentativeForm,
  RevokeAssignmentButton,
} from '@/components/admin/representatives-actions';
import { formatDate } from '@/lib/format';

export const metadata: Metadata = { title: 'Manage representatives' };

export default async function AdminRepresentativesPage() {
  const actor = await requirePageAdmin();
  const [assignments, profiles, courses] = await Promise.all([
    listCourseRepresentatives(actor),
    listProfiles(actor, { pageSize: 200 }),
    listCourses(actor, { includeArchived: false }),
  ]);

  const active = assignments.filter((assignment) => assignment.revokedAt === null);
  const revoked = assignments.filter((assignment) => assignment.revokedAt !== null);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Manage representatives"
        description="Appoint course representatives and give them the courses they may upload for."
      />

      <AssignRepresentativeForm
        students={profiles.items.map((profile) => ({
          id: profile.id,
          indexNumber: profile.indexNumber,
          displayName: profile.displayName,
          role: profile.role,
        }))}
        courses={courses.map((course) => ({
          id: course.id,
          courseName: course.courseName,
          courseCode: course.courseCode,
        }))}
      />

      <section className="space-y-3">
        <h2 className="text-sm font-semibold">Active assignments ({active.length})</h2>
        {active.length === 0 ? (
          <EmptyState
            title="No representatives appointed"
            description="Appoint a student above and assign them the courses they look after."
          />
        ) : (
          <div className="cv-card overflow-x-auto">
            <table className="cv-table">
              <thead>
                <tr>
                  <th>Representative</th>
                  <th>Course</th>
                  <th>Assigned</th>
                  <th>By</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {active.map((assignment) => (
                  <tr key={assignment.id}>
                    <td data-label="Representative">
                      <span className="font-medium text-navy">
                        {assignment.displayName ?? 'Unnamed'}
                      </span>
                      <span className="block font-mono text-xs text-faint">
                        {assignment.indexNumber}
                      </span>
                    </td>
                    <td data-label="Course" className="text-muted">
                      {assignment.courseName}
                      {assignment.courseCode ? ` (${assignment.courseCode})` : ''}
                    </td>
                    <td data-label="Assigned" className="whitespace-nowrap text-muted">
                      {formatDate(assignment.assignedAt)}
                    </td>
                    <td data-label="By" className="text-muted">
                      {assignment.assignedByName ?? '—'}
                    </td>
                    <td data-label="Actions" className="whitespace-nowrap sm:text-right">
                      <RevokeAssignmentButton assignmentId={assignment.id} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {revoked.length > 0 ? (
        <section className="space-y-3">
          <h2 className="text-sm font-semibold text-muted">Revoked ({revoked.length})</h2>
          <div className="cv-card overflow-x-auto">
            <table className="cv-table">
              <thead>
                <tr>
                  <th>Representative</th>
                  <th>Course</th>
                  <th>Revoked</th>
                </tr>
              </thead>
              <tbody>
                {revoked.map((assignment) => (
                  <tr key={assignment.id}>
                    <td data-label="Representative" className="text-muted">
                      {assignment.displayName ?? assignment.indexNumber}
                    </td>
                    <td data-label="Course" className="text-muted">
                      {assignment.courseName}
                    </td>
                    <td data-label="Revoked" className="whitespace-nowrap text-muted">
                      {formatDate(assignment.revokedAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}
    </div>
  );
}
