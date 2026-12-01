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
        eyebrow="Administration"
        title="Admin Overview"
        description="Review submissions, manage accounts, and keep the ClassVault library running smoothly."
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

      <section className="cv-card p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-navy">Recent activity</h2>
            <p className="mt-1 text-sm text-muted">A quick view of recent privileged actions across the platform.</p>
          </div>
          <Link href="/admin/audit-logs" className="cv-btn cv-btn-secondary">
            View full log
          </Link>
        </div>
        <div className="mt-5 space-y-3">
          {audit.items.length === 0 ? (
            <p className="text-sm text-muted">No activity recorded yet.</p>
          ) : (
            audit.items.map((entry) => (
              <div key={entry.id} className="flex flex-col gap-2 rounded-2xl border border-line bg-surface-2/20 p-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="font-mono text-xs text-navy">{entry.action}</p>
                  <p className="mt-1 text-sm text-muted">
                    {entry.actorName ?? 'System'} · {entry.entityType ?? '—'}
                  </p>
                </div>
                <p className="shrink-0 text-xs text-faint">{formatDateTime(entry.createdAt)}</p>
              </div>
            ))
          )}
        </div>
      </section>

      <section className="cv-card p-5 sm:p-6">
        <div className="max-w-2xl">
          <h2 className="text-base font-semibold text-navy">Quick actions</h2>
          <p className="mt-1 text-sm text-muted">Jump directly to the administrative areas that need attention most often.</p>
        </div>
        <div className="mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {[
            { href: '/admin/registrations', label: 'Review registrations', detail: 'Approve accounts and assign courses' },
            { href: '/admin/uploads', label: 'Review uploads', detail: 'Moderate pending submissions' },
            { href: '/admin/students', label: 'Manage students', detail: 'Accounts and approved index numbers' },
            { href: '/admin/courses', label: 'Manage courses', detail: 'Course catalog and enrollment' },
            { href: '/admin/representatives', label: 'Manage representatives', detail: 'Course rep assignments' },
            { href: '/admin/requests', label: 'Manage requests', detail: 'Student requests and reports' },
            { href: '/admin/password-resets', label: 'Password resets', detail: 'Issue one-time recovery links' },
            { href: '/admin/settings', label: 'Settings', detail: 'Platform behavior controls' },
          ].map((action) => (
            <Link key={action.href} href={action.href} className="rounded-2xl border border-line bg-surface-2/20 p-4 transition hover:border-line-strong hover:bg-surface">
              <p className="text-sm font-medium text-navy">{action.label}</p>
              <p className="mt-1 text-xs leading-5 text-faint">{action.detail}</p>
            </Link>
          ))}
        </div>
      </section>
    </div>
  );
}
