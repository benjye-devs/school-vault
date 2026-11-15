import type { Metadata } from 'next';
import Link from 'next/link';
import { requirePageAdmin } from '@/server/auth/guards';
import { getAdminStats, listAuditLogs } from '@/server/services/admin';
import { listMaterials } from '@/server/services/materials';
import { listRequests } from '@/server/services/requests';
import { PageHeader, StatTile, StatusBadge } from '@/components/ui';
import { DonutChart } from '@/components/donut-chart';
import { formatDateTime, titleCase } from '@/lib/format';

export const metadata: Metadata = { title: 'Administration' };

export default async function AdminPage() {
  const actor = await requirePageAdmin();

  const [stats, pending, requests, audit] = await Promise.all([
    getAdminStats(actor),
    listMaterials(actor, { status: 'pending', pageSize: 8 }),
    listRequests(actor, { status: 'open', pageSize: 8 }),
    listAuditLogs(actor, { pageSize: 10 }),
  ]);

  return (
    <div className="space-y-8">
      <PageHeader
        title="Administration"
        description="Review submissions, manage accounts and keep the library tidy."
      />

      <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label="Registered accounts" value={stats.registeredProfiles} />
        <StatTile label="Students" value={stats.students} />
        <StatTile label="Representatives" value={stats.representatives} />
        <StatTile label="Active courses" value={stats.activeCourses} />
        <StatTile
          label="Pending registrations"
          value={stats.pendingRegistrations}
          href="/admin/registrations"
          hint="Awaiting approval"
        />
        <StatTile
          label="Pending uploads"
          value={stats.pendingMaterials}
          href="/admin/uploads"
          hint="Waiting for review"
        />
        <StatTile label="Approved material" value={stats.approvedMaterials} href="/admin/materials" />
        <StatTile label="Rejected" value={stats.rejectedMaterials} />
        <StatTile label="Downloads" value={stats.downloads} hint="Recorded events" />
      </section>

      <div className="grid gap-6 lg:grid-cols-3">
        <section className="cv-card p-5">
          <h2 className="text-sm font-semibold">Accounts by role</h2>
          <p className="mt-1 text-xs text-faint">
            {stats.registeredProfiles} registered account{stats.registeredProfiles === 1 ? '' : 's'} in
            total.
          </p>
          <div className="mt-4">
            <DonutChart
              ariaLabel={`Accounts by role: ${stats.students} students, ${stats.representatives} course representatives, ${stats.admins} administrators.`}
              centerValue={stats.registeredProfiles}
              centerLabel="accounts"
              slices={[
                { label: 'Students', value: stats.students, color: 'var(--color-accent)' },
                {
                  label: 'Course reps',
                  value: stats.representatives,
                  color: 'var(--color-ok)',
                },
                { label: 'Administrators', value: stats.admins, color: 'var(--color-warn)' },
              ]}
            />
          </div>
        </section>

        <section className="cv-card p-5">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold">Waiting for review</h2>
            <Link href="/admin/uploads" className="text-sm text-accent hover:underline">
              Review all
            </Link>
          </div>
          {pending.items.length === 0 ? (
            <p className="mt-3 text-sm text-muted">Nothing is waiting for review.</p>
          ) : (
            <ul className="mt-3 space-y-2">
              {pending.items.map((material) => (
                <li key={material.id} className="border-b border-line pb-2 last:border-b-0">
                  <Link
                    href={`/materials/${material.id}`}
                    className="text-sm font-medium text-navy hover:text-accent hover:underline"
                  >
                    {material.title}
                  </Link>
                  <p className="text-xs text-faint">
                    {material.courseName} · {material.uploaderName ?? 'Unknown'} ·{' '}
                    {formatDateTime(material.createdAt)}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="cv-card p-5">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold">Open requests</h2>
            <Link href="/admin/requests" className="text-sm text-accent hover:underline">
              View all
            </Link>
          </div>
          {requests.items.length === 0 ? (
            <p className="mt-3 text-sm text-muted">There are no open requests.</p>
          ) : (
            <ul className="mt-3 space-y-2">
              {requests.items.map((request) => (
                <li key={request.id} className="border-b border-line pb-2 last:border-b-0">
                  <p className="text-sm font-medium text-navy">{request.title}</p>
                  <p className="text-xs text-faint">
                    {titleCase(request.kind)} · {request.courseName ?? 'General'} ·{' '}
                    {request.requesterName ?? 'Unknown'}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <section className="cv-card p-5">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold">Recent activity</h2>
          <Link href="/admin/audit-logs" className="text-sm text-accent hover:underline">
            Full log
          </Link>
        </div>
        <div className="mt-3 overflow-x-auto">
          <table className="cv-table">
            <thead>
              <tr>
                <th>When</th>
                <th>Who</th>
                <th>Action</th>
                <th>Entity</th>
              </tr>
            </thead>
            <tbody>
              {audit.items.map((entry) => (
                <tr key={entry.id}>
                  <td data-label="When" className="whitespace-nowrap text-muted">
                    {formatDateTime(entry.createdAt)}
                  </td>
                  <td data-label="Who" className="text-muted">
                    {entry.actorName ?? 'System'}
                  </td>
                  <td data-label="Action">
                    <span className="font-mono text-xs">{entry.action}</span>
                  </td>
                  <td data-label="Entity" className="text-muted">
                    {entry.entityType ?? '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="cv-card p-5">
        <h2 className="text-sm font-semibold">Quick actions</h2>
        <div className="mt-3 flex flex-wrap gap-2">
          <Link href="/admin/registrations" className="cv-btn cv-btn-secondary">
            Review registrations
          </Link>
          <Link href="/admin/students" className="cv-btn cv-btn-secondary">
            Manage students
          </Link>
          <Link href="/admin/courses" className="cv-btn cv-btn-secondary">
            Manage courses
          </Link>
          <Link href="/attendance" className="cv-btn cv-btn-secondary">
            Manage attendance
          </Link>
          <Link href="/admin/representatives" className="cv-btn cv-btn-secondary">
            Manage representatives
          </Link>
          <Link href="/admin/uploads" className="cv-btn cv-btn-secondary">
            Review uploads
          </Link>
          <Link href="/admin/password-resets" className="cv-btn cv-btn-secondary">
            Password resets
          </Link>
          <Link href="/admin/settings" className="cv-btn cv-btn-secondary">
            Settings
          </Link>
        </div>
      </section>
    </div>
  );
}
