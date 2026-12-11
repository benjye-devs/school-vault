import type { Metadata } from 'next';
import Link from 'next/link';
import { requirePageAdmin } from '@/server/auth/guards';
import { getAdminControlCentreOverview } from '@/server/services/admin';
import { PageHeader, StatTile, StatusBadge } from '@/components/ui';
import { DonutChart } from '@/components/donut-chart';
import { formatDateTime, roleLabel, titleCase } from '@/lib/format';

export const metadata: Metadata = { title: 'Admin Overview' };

function formatBytes(bytes: number): string {
  if (bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit += 1; }
  return `${value.toFixed(value >= 10 || unit === 0 ? 0 : 1)} ${units[unit]}`;
}

export default async function AdminPage() {
  const actor = await requirePageAdmin();
  const overview = await getAdminControlCentreOverview(actor);
  const { stats, pendingMaterials, openRequests, recentAudit, recentRegistrations, storage, attendance } = overview;

  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow="Administration"
        title="Control Centre Overview"
        description="Real-time operational visibility across users, academics, attendance, content, and security."
      />

      <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label="Registered accounts" value={stats.registeredProfiles} href="/admin/users" />
        <StatTile label="Active students" value={stats.activeStudents} hint="Approved & active" href="/admin/users?role=student&status=active" />
        <StatTile label="Course representatives" value={stats.representatives} href="/admin/users?role=course_rep" />
        <StatTile label="Active courses" value={stats.activeCourses} href="/admin/academic" />
        <StatTile label="Pending registrations" value={stats.pendingRegistrations} href="/admin/users?tab=registrations" hint="Needs review" />
        <StatTile label="Pending uploads" value={stats.pendingMaterials} href="/admin/content?tab=uploads" hint="Needs moderation" />
        <StatTile label="Open requests" value={stats.openRequests} href="/admin/content?tab=requests" />
        <StatTile label="Attendance sessions" value={attendance.totalSessions} href="/admin/attendance" hint={`${attendance.finalizedSessions} finalized`} />
      </section>

      <div className="grid gap-6 xl:grid-cols-3">
        <section className="cv-card p-5">
          <h2 className="text-sm font-semibold">Accounts by role</h2>
          <p className="mt-1 text-xs text-faint">Live counts from registered profiles.</p>
          <div className="mt-4">
            <DonutChart
              ariaLabel={`Accounts by role: ${stats.students} students, ${stats.representatives} course representatives, ${stats.admins} administrators.`}
              centerValue={stats.registeredProfiles}
              centerLabel="accounts"
              slices={[
                { label: 'Students', value: stats.students, color: 'var(--color-accent)' },
                { label: 'Course reps', value: stats.representatives, color: 'var(--color-ok)' },
                { label: 'Administrators', value: stats.admins, color: 'var(--color-warn)' },
              ]}
            />
          </div>
        </section>

        <section className="cv-card p-5">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-sm font-semibold">Pending uploads</h2>
            <Link href="/admin/content?tab=uploads" className="text-sm text-accent hover:underline">Review</Link>
          </div>
          {pendingMaterials.length === 0 ? (
            <p className="mt-3 text-sm text-muted">No uploads are waiting for review.</p>
          ) : (
            <ul className="mt-3 space-y-2">
              {pendingMaterials.map((material) => (
                <li key={material.id} className="border-b border-line pb-2 last:border-b-0">
                  <Link href={`/materials/${material.id}`} className="text-sm font-medium text-navy hover:text-accent hover:underline">{material.title}</Link>
                  <p className="text-xs text-faint">{material.courseName} ? {material.uploaderName ?? 'Unknown'} ? {formatDateTime(material.createdAt)}</p>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="cv-card p-5">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-sm font-semibold">Storage (database-tracked)</h2>
            <Link href="/admin/content?tab=storage" className="text-sm text-accent hover:underline">Details</Link>
          </div>
          <dl className="mt-3 space-y-2 text-sm">
            <div className="flex justify-between gap-3"><dt className="text-muted">Materials</dt><dd className="font-medium text-navy">{storage.materialCount} ({formatBytes(storage.materialBytes)})</dd></div>
            <div className="flex justify-between gap-3"><dt className="text-muted">Timetables</dt><dd className="font-medium text-navy">{storage.timetableCount} ({formatBytes(storage.timetableBytes)})</dd></div>
            <div className="flex justify-between gap-3"><dt className="text-muted">Assignment files</dt><dd className="font-medium text-navy">{storage.assignmentFileCount} ({formatBytes(storage.assignmentBytes)})</dd></div>
            <div className="flex justify-between gap-3 border-t border-line pt-2"><dt className="text-muted">Tracked total</dt><dd className="font-semibold text-navy">{formatBytes(storage.totalBytes)}</dd></div>
          </dl>
          <p className="mt-3 text-xs text-faint">Totals are calculated from database-tracked file records; storage bucket objects are cross-checked in Content & Storage.</p>
        </section>
      </div>

      <div className="grid gap-6 xl:grid-cols-2">
        <section className="cv-card p-5 sm:p-6">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-navy">Recent registrations</h2>
              <p className="mt-1 text-sm text-muted">Latest account requests and decisions.</p>
            </div>
            <Link href="/admin/users?tab=registrations" className="cv-btn cv-btn-secondary">Manage</Link>
          </div>
          <div className="mt-4 space-y-3">
            {recentRegistrations.length === 0 ? <p className="text-sm text-muted">No registrations yet.</p> : recentRegistrations.map((r) => (
              <div key={r.id} className="flex flex-col gap-2 rounded-2xl border border-line bg-surface-2/20 p-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-navy">{r.displayName ?? r.indexNumber}</p>
                  <p className="mt-1 text-xs text-faint font-mono">{r.indexNumber} ? {r.email ?? 'No email'}</p>
                </div>
                <div className="flex items-center gap-2">
                  <StatusBadge status={r.registrationStatus} />
                  <span className="text-xs text-faint">{formatDateTime(r.requestedAt)}</span>
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="cv-card p-5 sm:p-6">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-navy">Open requests</h2>
              <p className="mt-1 text-sm text-muted">Student requests requiring attention.</p>
            </div>
            <Link href="/admin/content?tab=requests" className="cv-btn cv-btn-secondary">View</Link>
          </div>
          <div className="mt-4 space-y-3">
            {openRequests.length === 0 ? <p className="text-sm text-muted">No open requests.</p> : openRequests.map((request) => (
              <div key={request.id} className="rounded-2xl border border-line bg-surface-2/20 p-4">
                <p className="text-sm font-medium text-navy">{request.title}</p>
                <p className="mt-1 text-xs text-faint">{titleCase(request.kind)} ? {request.courseName ?? 'General'} ? {request.requesterName ?? 'Unknown'}</p>
              </div>
            ))}
          </div>
        </section>
      </div>

      <section className="cv-card p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-navy">Recent admin/security activity</h2>
            <p className="mt-1 text-sm text-muted">Latest audited privileged actions.</p>
          </div>
          <Link href="/admin/security" className="cv-btn cv-btn-secondary">Security & audit</Link>
        </div>
        <div className="mt-5 space-y-3">
          {recentAudit.length === 0 ? <p className="text-sm text-muted">No activity recorded yet.</p> : recentAudit.map((entry) => (
            <div key={entry.id} className="flex flex-col gap-2 rounded-2xl border border-line bg-surface-2/20 p-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <p className="font-mono text-xs text-navy">{entry.action}</p>
                <p className="mt-1 text-sm text-muted">{entry.actorName ?? 'System'}{entry.actorRole ? ` ? ${roleLabel(entry.actorRole)}` : ''} ? {entry.entityType ?? '?'}</p>
              </div>
              <p className="shrink-0 text-xs text-faint">{formatDateTime(entry.createdAt)}</p>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
