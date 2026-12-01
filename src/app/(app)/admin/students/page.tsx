import type { Metadata } from 'next';
import { requirePageAdmin } from '@/server/auth/guards';
import { listApprovedStudents, listProfiles, listUnenrolledStudents } from '@/server/services/admin';
import { listCourses } from '@/server/services/catalog';
import { EmptyState, PageHeader, StatusBadge } from '@/components/ui';
import { AddApprovedStudentForm, ImportApprovedStudentsForm } from '@/components/admin/students-actions';
import { UnenrolledStudentsQueue } from '@/components/admin/unenrolled-students-queue';
import { BulkEnrollAllStudentsButton } from '@/components/admin/bulk-enroll-all-students';
import {
  ChangeIndexNumberButton,
  DeleteApprovedStudentButton,
  DeleteProfileButton,
} from '@/components/admin/profile-actions';
import { formatDate, roleLabel } from '@/lib/format';

export const metadata: Metadata = { title: 'Manage students' };

export default async function AdminStudentsPage() {
  const actor = await requirePageAdmin();
  const [approved, profiles, unenrolled, courses] = await Promise.all([
    listApprovedStudents(actor),
    listProfiles(actor, { pageSize: 100 }),
    listUnenrolledStudents(actor),
    listCourses(actor, { includeArchived: false }),
  ]);

  const registered = approved.filter((student) => student.registeredProfileId !== null);

  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow="Administration"
        title="Students"
        description="Manage approved index numbers, review registered accounts, and keep student access clean and auditable."
      />

      <div className="flex flex-wrap items-center gap-3">
        <UnenrolledStudentsQueue
          students={unenrolled.map((student) => ({
            id: student.id,
            indexNumber: student.indexNumber,
            displayName: student.displayName,
            programme: student.programme,
            level: student.level,
          }))}
          courses={courses.map((course) => ({
            id: course.id,
            courseName: course.courseName,
            courseCode: course.courseCode,
          }))}
        />
        <BulkEnrollAllStudentsButton
          courses={courses.map((course) => ({
            id: course.id,
            courseName: course.courseName,
            courseCode: course.courseCode,
          }))}
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <AddApprovedStudentForm />
        <ImportApprovedStudentsForm />
      </div>

      <section className="space-y-3">
        <h2 className="text-sm font-semibold">Approved index numbers ({approved.length})</h2>
        {approved.length === 0 ? (
          <EmptyState
            title="No index numbers approved yet"
            description="Approve an index number above so that its holder can register an account."
          />
        ) : (
          <div className="grid gap-4">
            {approved.map((student) => (
              <article key={student.id} className="cv-card p-5">
                <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0 space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-mono text-sm font-medium text-navy">{student.indexNumber}</p>
                      <StatusBadge status={student.approved ? 'active' : 'disabled'} />
                    </div>
                    <p className="text-sm text-muted">{student.fullName ?? 'No name on record'}</p>
                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-faint">
                      <span>Approved {formatDate(student.createdAt)}</span>
                      <span>{student.registeredProfileId ? `Registered ${formatDate(student.claimedAt)}` : 'Not registered yet'}</span>
                    </div>
                  </div>
                  <div className="shrink-0">
                    {student.registeredProfileId ? (
                      <span className="inline-flex rounded-full bg-surface-2 px-3 py-1 text-xs font-medium text-muted">Account linked</span>
                    ) : (
                      <DeleteApprovedStudentButton approvedStudentId={student.id} indexNumber={student.indexNumber} />
                    )}
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      <section className="space-y-4">
        <div className="max-w-3xl">
          <h2 className="text-base font-semibold text-navy">Accounts ({profiles.total})</h2>
          <p className="mt-1 text-sm leading-6 text-muted">
            Manage registered accounts, review access status, and keep admin/student identities separate when needed.
          </p>
        </div>
        {profiles.items.length === 0 ? (
          <EmptyState title="No accounts yet" description="Registered students will appear here." />
        ) : (
          <div className="grid gap-4">
            {profiles.items.map((profile) => (
              <article key={profile.id} className="cv-card p-5 sm:p-6">
                <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
                  <div className="min-w-0 space-y-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-base font-semibold text-navy">{profile.displayName ?? 'Unnamed account'}</p>
                      <StatusBadge status={profile.accountStatus} />
                      <StatusBadge status={profile.registrationStatus} />
                    </div>
                    <div className="grid gap-3 text-sm sm:grid-cols-2 xl:grid-cols-4">
                      <div><p className="text-xs font-medium uppercase tracking-wide text-faint">Index number</p><p className="mt-1 font-mono text-xs text-navy">{profile.indexNumber}</p></div>
                      <div><p className="text-xs font-medium uppercase tracking-wide text-faint">Role</p><p className="mt-1 text-muted">{roleLabel(profile.role)}</p></div>
                      <div><p className="text-xs font-medium uppercase tracking-wide text-faint">Last seen</p><p className="mt-1 text-muted">{profile.lastActiveAt ? formatDate(profile.lastActiveAt) : '—'}</p></div>
                      <div><p className="text-xs font-medium uppercase tracking-wide text-faint">Account</p><p className="mt-1 text-muted">{profile.id === actor.id ? 'Current administrator' : 'Managed account'}</p></div>
                    </div>
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    <ChangeIndexNumberButton profileId={profile.id} indexNumber={profile.indexNumber} isSelf={profile.id === actor.id} />
                    {profile.id === actor.id ? (
                      <span className="rounded-full bg-surface-2 px-3 py-1.5 text-xs font-medium text-muted">This is you</span>
                    ) : (
                      <DeleteProfileButton profileId={profile.id} label={profile.displayName ?? profile.indexNumber} />
                    )}
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      <p className="text-xs text-faint">
        {registered.length} of {approved.length} approved index numbers have been claimed.
      </p>
    </div>
  );
}
