import type { Metadata } from 'next';
import { requirePageAdmin } from '@/server/auth/guards';
import { listApprovedStudents, listProfiles } from '@/server/services/admin';
import { EmptyState, PageHeader, StatusBadge } from '@/components/ui';
import { AddApprovedStudentForm, ImportApprovedStudentsForm } from '@/components/admin/students-actions';
import {
  ChangeIndexNumberButton,
  DeleteApprovedStudentButton,
  DeleteProfileButton,
} from '@/components/admin/profile-actions';
import { formatDate, roleLabel } from '@/lib/format';

export const metadata: Metadata = { title: 'Manage students' };

export default async function AdminStudentsPage() {
  const actor = await requirePageAdmin();
  const [approved, profiles] = await Promise.all([
    listApprovedStudents(actor),
    listProfiles(actor, { pageSize: 100 }),
  ]);

  const registered = approved.filter((student) => student.registeredProfileId !== null);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Manage students"
        description="Review accounts and their registration status. Index numbers on the approved list can register and start using the library immediately; anyone else may register and wait for approval."
      />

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
          <div className="cv-card overflow-x-auto">
            <table className="cv-table">
              <thead>
                <tr>
                  <th>Index number</th>
                  <th>Name</th>
                  <th>Status</th>
                  <th>Registered</th>
                  <th>Approved on</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {approved.map((student) => (
                  <tr key={student.id}>
                    <td data-label="Index number" className="font-mono text-xs">
                      {student.indexNumber}
                    </td>
                    <td data-label="Name" className="text-muted">
                      {student.fullName ?? '—'}
                    </td>
                    <td data-label="Status">
                      <StatusBadge status={student.approved ? 'active' : 'disabled'} />
                    </td>
                    <td data-label="Registered" className="text-muted">
                      {student.registeredProfileId ? (
                        <>
                          {student.registeredName ?? 'Registered'}
                          <span className="block text-xs text-faint">
                            {formatDate(student.claimedAt)}
                          </span>
                        </>
                      ) : (
                        'Not yet'
                      )}
                    </td>
                    <td data-label="Approved on" className="whitespace-nowrap text-muted">
                      {formatDate(student.createdAt)}
                    </td>
                    <td data-label="Actions">
                      {student.registeredProfileId ? (
                        <span className="text-xs text-faint">Registered</span>
                      ) : (
                        <DeleteApprovedStudentButton
                          approvedStudentId={student.id}
                          indexNumber={student.indexNumber}
                        />
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="space-y-3">
        <h2 className="text-sm font-semibold">Accounts ({profiles.total})</h2>
        <p className="text-xs text-faint">
          To keep an admin sign-in separate from your student identity, change your own
          account to a dedicated index number. The old index is released, so you can then
          register normally with your real student index and be marked for attendance.
        </p>
        {profiles.items.length === 0 ? (
          <EmptyState title="No accounts yet" description="Registered students will appear here." />
        ) : (
          <div className="cv-card overflow-x-auto">
            <table className="cv-table">
              <thead>
                <tr>
                  <th>Index number</th>
                  <th>Name</th>
                  <th>Role</th>
                  <th>Status</th>
                  <th>Registration</th>
                  <th>Last seen</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {profiles.items.map((profile) => (
                  <tr key={profile.id}>
                    <td data-label="Index number" className="font-mono text-xs">
                      {profile.indexNumber}
                    </td>
                    <td data-label="Name" className="text-muted">
                      {profile.displayName ?? '—'}
                    </td>
                    <td data-label="Role" className="text-muted">
                      {roleLabel(profile.role)}
                    </td>
                    <td data-label="Status">
                      <StatusBadge status={profile.accountStatus} />
                    </td>
                    <td data-label="Registration">
                      <StatusBadge status={profile.registrationStatus} />
                    </td>
                    <td data-label="Last seen" className="whitespace-nowrap text-muted">
                      {profile.lastActiveAt ? formatDate(profile.lastActiveAt) : '—'}
                    </td>
                    <td data-label="Actions">
                      <div className="flex flex-col items-start gap-2">
                        <ChangeIndexNumberButton
                          profileId={profile.id}
                          indexNumber={profile.indexNumber}
                          isSelf={profile.id === actor.id}
                        />
                        {profile.id === actor.id ? (
                          <span className="text-xs text-faint">This is you</span>
                        ) : (
                          <DeleteProfileButton
                            profileId={profile.id}
                            label={profile.displayName ?? profile.indexNumber}
                          />
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <p className="text-xs text-faint">
        {registered.length} of {approved.length} approved index numbers have been claimed.
      </p>
    </div>
  );
}
