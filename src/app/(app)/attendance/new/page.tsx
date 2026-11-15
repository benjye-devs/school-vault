import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { requirePageActor } from '@/server/auth/guards';
import { listCourses, listUploadableCourses } from '@/server/services/catalog';
import { PageHeader } from '@/components/ui';
import { CreateSessionForm } from '@/components/attendance/create-session-form';

export const metadata: Metadata = {
  title: 'New Attendance Session',
};

export default async function NewAttendanceSessionPage() {
  const actor = await requirePageActor();

  if (actor.role === 'student') {
    redirect('/attendance');
  }

  const isAdmin = actor.role === 'admin';
  const courses = isAdmin
    ? await listCourses(actor, { includeArchived: false })
    : await listUploadableCourses(actor);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Create Attendance Session"
        description="Set up a new session date and time to start taking attendance for your class."
      />
      <CreateSessionForm courses={courses} isAdmin={isAdmin} />
    </div>
  );
}
