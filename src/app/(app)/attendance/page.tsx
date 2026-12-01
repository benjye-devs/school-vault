import type { Metadata } from 'next';
import Link from 'next/link';
import { Plus } from 'lucide-react';
import { requirePageActor } from '@/server/auth/guards';
import {
  getAdminAttendanceOverview,
  getCourseRepAttendanceSummary,
  getStudentAttendance,
} from '@/server/services/attendance';
import { PageHeader } from '@/components/ui';
import { StudentAttendanceView } from '@/components/attendance/student-attendance-view';
import { CourseRepAttendanceView } from '@/components/attendance/course-rep-attendance-view';
import { AdminAttendanceView } from '@/components/attendance/admin-attendance-view';
import { AttendanceCheckIn } from '@/components/attendance/attendance-check-in';

export const metadata: Metadata = {
  title: 'Attendance',
  description: 'Manage and track class attendance.',
};

export default async function AttendancePage() {
  const actor = await requirePageActor();

  if (actor.role === 'admin') {
    const overview = await getAdminAttendanceOverview(actor);
    return (
      <div className="space-y-8">
        <PageHeader
          title="Attendance Overview"
          description="Monitor attendance sessions and student rates across all university courses."
          actions={
            <Link href="/attendance/new" className="cv-btn cv-btn-primary">
              <Plus size={16} />
              New Attendance Session
            </Link>
          }
        />
        <AdminAttendanceView overview={overview} />
      </div>
    );
  }

  if (actor.role === 'course_rep') {
    const summary = await getCourseRepAttendanceSummary(actor);
    return (
      <div className="space-y-8">
        <PageHeader
          title="Attendance Management"
          description="Create attendance sessions and mark attendance for students in your assigned courses."
          actions={
            <Link href="/attendance/new" className="cv-btn cv-btn-primary">
              <Plus size={16} />
              New Attendance Session
            </Link>
          }
        />
        <CourseRepAttendanceView summary={summary} />
      </div>
    );
  }

  // Student view
  const { stats, history } = await getStudentAttendance(actor);
  return (
    <div className="space-y-8">
      <PageHeader
        title="My Attendance"
        description="View your personal attendance record, percentage, and history across all classes."
      />
      <AttendanceCheckIn />
      <StudentAttendanceView stats={stats} history={history} />
    </div>
  );
}
