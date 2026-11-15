import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { AttendanceAnalyticsDashboard } from '@/components/attendance/attendance-analytics-dashboard';
import { PageHeader } from '@/components/ui';
import { requirePageActor } from '@/server/auth/guards';
import { getAttendanceAnalytics } from '@/server/services/attendance-analytics';

export const metadata: Metadata = {
  title: 'Attendance analytics',
  description: 'Attendance performance, monthly trends and student reports.',
};

export default async function AttendanceAnalyticsPage() {
  const actor = await requirePageActor();
  if (actor.role === 'student') redirect('/attendance');

  const analytics = await getAttendanceAnalytics(actor);
  return (
    <div className="space-y-6">
      <PageHeader
        title="Attendance Analytics"
        description="Monitor attendance performance, identify students who may need support, and download reports."
      />
      <AttendanceAnalyticsDashboard initialAnalytics={analytics} />
      <p className="text-xs text-muted">
        Enrollment dates define the sessions included for each student. Pending marks and draft sessions do not affect attendance percentages.
      </p>
    </div>
  );
}
