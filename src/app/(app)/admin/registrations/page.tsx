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
    <div className="space-y-8">
      <PageHeader
        eyebrow="Administration"
        title="Registrations"
        description="Review new account requests, approve access, and assign the right starting courses."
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
          <div className="grid gap-4">
            {result.items.map((registration) => (
              <article key={registration.id} className="cv-card overflow-hidden p-5 sm:p-6">
                <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
                  <div className="min-w-0 space-y-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-base font-semibold text-navy">
                        {registration.displayName ?? 'Unnamed applicant'}
                      </h2>
                      <StatusBadge status={registration.registrationStatus} />
                    </div>
                    <div className="grid gap-3 text-sm sm:grid-cols-2 xl:grid-cols-4">
                      <div>
                        <p className="text-xs font-medium uppercase tracking-wide text-faint">Index number</p>
                        <p className="mt-1 font-mono text-xs text-navy">{registration.indexNumber}</p>
                      </div>
                      <div>
                        <p className="text-xs font-medium uppercase tracking-wide text-faint">Contact</p>
                        <p className="mt-1 text-muted">{registration.email ?? 'No email provided'}</p>
                        <p className="text-xs text-faint">{roleLabel(registration.role)}</p>
                      </div>
                      <div>
                        <p className="text-xs font-medium uppercase tracking-wide text-faint">Programme</p>
                        <p className="mt-1 text-muted">{registration.programme ?? '—'}</p>
                        <p className="text-xs text-faint">{registration.level ? `Level ${registration.level}` : 'Level not provided'}</p>
                      </div>
                      <div>
                        <p className="text-xs font-medium uppercase tracking-wide text-faint">Requested</p>
                        <p className="mt-1 text-muted">{formatDateTime(registration.requestedAt)}</p>
                        {registration.reviewedAt ? (
                          <p className="text-xs text-faint">
                            Reviewed by {registration.reviewerName ?? 'Administrator'} · {formatDateTime(registration.reviewedAt)}
                          </p>
                        ) : null}
                      </div>
                    </div>
                    {registration.rejectionReason ? (
                      <p className="rounded-xl bg-danger-soft px-3 py-2 text-sm text-danger">
                        {registration.rejectionReason}
                      </p>
                    ) : null}
                  </div>

                  <div className="w-full max-w-xl rounded-2xl border border-line bg-surface-2/30 p-4 lg:w-[28rem]">
                    <p className="mb-3 text-xs font-semibold uppercase tracking-[0.08em] text-faint">Decision</p>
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
                  </div>
                </div>
              </article>
            ))}
          </div>

          <Pagination page={result.page} pageCount={result.pageCount} buildHref={buildHref} />
        </>
      )}

      <p className="text-xs leading-5 text-faint">
        Every new registration waits here, including index numbers already on the approved list.
        Pending and rejected accounts can sign in, but cannot read the library or assignments.
      </p>
    </div>
  );
}
