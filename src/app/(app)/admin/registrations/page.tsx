import type { Metadata } from 'next';
import { requirePageAdmin } from '@/server/auth/guards';
import { listRegistrations } from '@/server/services/admin';
import { listCourses } from '@/server/services/catalog';
import { EmptyState, PageHeader, Pagination, StatusBadge } from '@/components/ui';
import { QueueFilters } from '@/components/queue-filters';
import { RegistrationActions } from '@/components/admin/registration-actions';
import { formatDateTime, roleLabel } from '@/lib/format';
import type { RegistrationStatus } from '@/lib/types';

export const metadata: Metadata = { title: 'Registrations' };

const FILTERS: Array<{ value: RegistrationStatus | 'all'; label: string }> = [
  { value: 'pending', label: 'Pending' },
  { value: 'approved', label: 'Approved' },
  { value: 'rejected', label: 'Rejected' },
  { value: 'all', label: 'All' },
];

function normaliseFilter(value: string | undefined): RegistrationStatus | 'all' {
  if (value === 'all' || value === 'approved' || value === 'rejected' || value === 'pending') {
    return value;
  }
  return 'pending';
}

export default async function AdminRegistrationsPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; q?: string; page?: string }>;
}) {
  const actor = await requirePageAdmin();
  const params = await searchParams;

  const status = normaliseFilter(params.status);
  const page = Number.parseInt(params.page ?? '1', 10) || 1;

  const [result, courses] = await Promise.all([
    listRegistrations(actor, {
      status: status === 'all' ? undefined : status,
      q: params.q,
      page,
      pageSize: 30,
    }),
    listCourses(actor, { includeArchived: false }),
  ]);

  const buildHref = (target: number) => {
    const query = new URLSearchParams();
    query.set('status', status);
    if (params.q) query.set('q', params.q);
    query.set('page', String(target));
    return `/admin/registrations?${query.toString()}`;
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Registrations"
        description="New accounts wait here until you approve them and choose their initial courses. Only the courses you select become available to the student."
      />

      <QueueFilters
        basePath="/admin/registrations"
        status={status}
        statuses={FILTERS.map((filter) => ({
          value: filter.value === 'all' ? '' : filter.value,
          label: filter.label,
        }))}
        query={params.q}
        queryPlaceholder="Index number, name or e-mail"
      />

      {result.items.length === 0 ? (
        <EmptyState
          title={status === 'pending' ? 'Nothing waiting for approval' : 'No registrations found'}
          description={
            status === 'pending'
              ? 'New self-registrations will appear here for review.'
              : 'Try a different filter or search term.'
          }
        />
      ) : (
        <>
          <div className="cv-card overflow-x-auto">
            <table className="cv-table">
              <thead>
                <tr>
                  <th>Applicant</th>
                  <th>Programme / level</th>
                  <th>Requested</th>
                  <th>Status</th>
                  <th>Decision</th>
                </tr>
              </thead>
              <tbody>
                {result.items.map((registration) => (
                  <tr key={registration.id}>
                    <td data-label="Applicant">
                      <p className="font-medium text-navy">
                        {registration.displayName ?? 'Unnamed applicant'}
                      </p>
                      <p className="font-mono text-xs text-faint">{registration.indexNumber}</p>
                      {registration.email ? (
                        <p className="text-xs text-muted">{registration.email}</p>
                      ) : null}
                      <p className="text-xs text-faint">{roleLabel(registration.role)}</p>
                    </td>
                    <td data-label="Programme / level" className="text-muted">
                      {registration.programme ?? '—'}
                      {registration.level ? (
                        <span className="block text-xs text-faint">Level {registration.level}</span>
                      ) : null}
                    </td>
                    <td data-label="Requested" className="whitespace-nowrap text-xs text-muted">
                      {formatDateTime(registration.requestedAt)}
                    </td>
                    <td data-label="Status">
                      <StatusBadge status={registration.registrationStatus} />
                      {registration.rejectionReason ? (
                        <p className="mt-1 max-w-xs text-xs text-danger">
                          {registration.rejectionReason}
                        </p>
                      ) : null}
                    </td>
                    <td data-label="Decision">
                      <RegistrationActions
                        profileId={registration.id}
                        status={registration.registrationStatus}
                        courses={courses.map((course) => ({
                          id: course.id,
                          courseName: course.courseName,
                          courseCode: course.courseCode,
                          academicYear: course.academicYear,
                          semester: course.semester,
                        }))}
                        requireCourses={registration.role === 'student'}
                        programme={registration.programme}
                        level={registration.level}
                      />
                      {registration.reviewedAt ? (
                        <p className="mt-1 text-xs text-faint">
                          {registration.reviewerName ?? 'Administrator'}
                          <span className="block">{formatDateTime(registration.reviewedAt)}</span>
                        </p>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <Pagination page={result.page} pageCount={result.pageCount} buildHref={buildHref} />
        </>
      )}

      <p className="text-xs text-faint">
        Every new registration waits here, including index numbers already on the approved list.
        Pending and rejected accounts can sign in, but cannot read the library or assignments.
      </p>
    </div>
  );
}
