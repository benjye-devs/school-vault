import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { canManageAssignments, requirePageActor } from '@/server/auth/guards';
import { listUploadableCourses } from '@/server/services/catalog';
import { PageHeader } from '@/components/ui';
import { AssignmentForm } from '@/components/assignments/assignment-form';

export const metadata: Metadata = { title: 'New assignment' };

export default async function NewAssignmentPage() {
  const actor = await requirePageActor();
  if (!canManageAssignments(actor)) redirect('/assignments');

  const courses = await listUploadableCourses(actor);

  return (
    <div className="space-y-6">
      <div>
        <Link href="/assignments/manage" className="text-sm text-muted hover:text-accent">
          ← Manage assignments
        </Link>
      </div>

      <PageHeader
        title="New assignment"
        description="Set a notice for one of your courses. You can save it as a draft and publish it later."
      />

      <AssignmentForm
        mode="create"
        courses={courses.map((course) => ({
          id: course.id,
          courseName: course.courseName,
          courseCode: course.courseCode,
        }))}
      />
    </div>
  );
}
