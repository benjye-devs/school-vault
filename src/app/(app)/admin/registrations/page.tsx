import type { Metadata } from 'next';
import Link from 'next/link';
import { requirePageAdmin } from '@/server/auth/guards';
import { listRegistrations } from '@/server/services/admin';
import { EmptyState, PageHeader, Pagination, StatusBadge } from '@/components/ui';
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

  const result = await listRegistrations(actor, {
    status: status === 'all' ? undefined : status,
    q: params.q,
    page,
    pageSize: 30,
  });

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
        description="New accounts for index numbers that are not already on the approved list wait here until you approve them. Approving gives the student access to the library and their course assignments."
      />

      <div className="flex flex-wrap items-center gap-2">
        {FILTERS.map((filter) => {
          const query = new URLSearchParams();
          if (filter.value !== 'all') query.set('status', filter.value);
          if (params.q) query.set('q', params.q);
          const href = `/admin/registrations?${query.toString()}`;
          const active = filter.value === status;
          return (
            <Link
              key={filter.value}
              href={href}
              className={`cv-btn px-3 py-1.5 text-sm ${active ? 'cv-btn-primary' : 'cv-btn-secondary'}`}
            >
              {filter.label}
            </Link>
          );
        })}
      </div>

      <form action="/admin/registrations" method="get" className="cv-card flex flex-wrap items-end gap-3 p-3">
        <input type="hidden" name="status" value={status} />
        <div className="min-w-56 flex-1">
          <label className="cv-label text-xs" htmlFor="q">
            Search
          </label>
          <input
            id="q"
            name="q"
            defaultValue={params.q ?? ''}
            placeholder="Index number, name or e-mail"
            className="cv-input py-1.5 text-sm"
          />
        </div>
        <button type="submit" className="cv-btn cv-btn-secondary">
          Search
        </button>
        {params.q ? (
          <Link href={`/admin/registrations?status=${status}`} className="cv-btn cv-btn-ghost">
            Clear
          </Link>
        ) : null}
      </form>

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
        Index numbers on the approved list skip this queue. Pending and rejected accounts can sign
        in, but cannot read the library or assignments.
      </p>
    </div>
  );
}
