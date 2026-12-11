import type { Metadata } from 'next';
import Link from 'next/link';
import { requirePageAdmin } from '@/server/auth/guards';
import { getAdminControlCentreOverview } from '@/server/services/admin';
import { getAttendanceAnalytics } from '@/server/services/attendance-analytics';
import { listCourses } from '@/server/services/catalog';
import { AttendanceAnalyticsDashboard } from '@/components/attendance/attendance-analytics-dashboard';
import { EmptyState, PageHeader, StatTile } from '@/components/ui';
import { formatDateTime } from '@/lib/format';

export const metadata: Metadata = { title: 'Attendance Management' };

export default async function AdminAttendancePage() {
  const actor = await requirePageAdmin();
  const [overview, courses, analytics] = await Promise.all([
    getAdminControlCentreOverview(actor),
    listCourses(actor, { includeArchived: false }),
    getAttendanceAnalytics(actor),
  ]);

  return (
    <div className="space-y-8">
      <PageHeader eyebrow="Administration" title="Attendance Management" description="Monitor attendance sessions, records, and analytics. Existing QR/GPS/duplicate/token server-side validation remains enforced." />

      <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label="Total sessions" value={overview.attendance.totalSessions} />
        <StatTile label="Open sessions" value={overview.attendance.openSessions} />
        <StatTile label="Finalized sessions" value={overview.attendance.finalizedSessions} />
        <StatTile label="Attendance records" value={overview.attendance.records} />
      </section>

      <section className="cv-card p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-navy">Session monitoring & course access</h2>
            <p className="mt-1 text-sm text-muted">Admins can monitor sessions by course. Creation/finalization still uses existing protected attendance flows.</p>
          </div>
          <Link href="/attendance/analytics" className="cv-btn cv-btn-secondary">Open full analytics</Link>
        </div>
        {courses.length === 0 ? <div className="mt-4"><EmptyState title="No active courses" description="Create a course to start attendance tracking." /></div> : (
          <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {courses.map((course) => (
              <Link key={course.id} href={`/attendance?courseId=${course.id}`} className="rounded-2xl border border-line bg-surface-2/20 p-4 transition hover:border-line-strong hover:bg-surface">
                <p className="font-medium text-navy">{course.courseName}</p>
                <p className="mt-1 text-xs text-faint">{course.courseCode ?? 'No code'} ? {course.academicYear} ? Semester {course.semester}</p>
              </Link>
            ))}
          </div>
        )}
      </section>

      <section className="space-y-3">
        <div>
          <h2 className="text-base font-semibold text-navy">Analytics and reports</h2>
          <p className="mt-1 text-sm text-muted">Uses real attendance records. Exports use the existing protected report endpoints.</p>
        </div>
        <AttendanceAnalyticsDashboard initialAnalytics={analytics} />
      </section>

      <section className="cv-card p-5 sm:p-6">
        <h2 className="text-base font-semibold text-navy">Security & integrity notes</h2>
        <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-muted">
          <li>QR tokens are server-generated and validated server-side; expiry is bound to the session check-in deadline.</li>
          <li>GPS/geofence/accuracy checks and duplicate attendance protections are enforced server-side.</li>
          <li>Attendance records are not edited from this page to avoid unauthorized manual record manipulation; session/finalization flows remain audited.</li>
        </ul>
        <p className="mt-3 text-xs text-faint">Overview generated at {formatDateTime(new Date().toISOString())}.</p>
      </section>
    </div>
  );
}
