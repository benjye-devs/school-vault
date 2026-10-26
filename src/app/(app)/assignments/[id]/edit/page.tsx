import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { canUploadIntoCourse, requirePageActor } from '@/server/auth/guards';
import { getAssignment } from '@/server/services/assignments';
import { listUploadableCourses } from '@/server/services/catalog';
import { PageHeader } from '@/components/ui';
import { AssignmentForm } from '@/components/assignments/assignment-form';

export const metadata: Metadata = { title: 'Edit assignment' };

export default async function EditAssignmentPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const actor = await requirePageActor();
  const { id } = await params;

  let assignment;
  try {
    assignment = await getAssignment(actor, id);
  } catch {
    notFound();
  }

  const allowed = await canUploadIntoCourse(actor, assignment.courseId);
  if (!allowed) redirect(`/assignments/${assignment.id}`);

  const courses = await listUploadableCourses(actor);

  return (
    <div className="space-y-6">
      <div>
        <Link href={`/assignments/${assignment.id}`} className="text-sm text-muted hover:text-accent">
          ← Back to the assignment
        </Link>
      </div>

      <PageHeader
        title="Edit assignment"
        description="Update the notice, instructions or deadline. The course cannot be changed."
      />

      <AssignmentForm
        mode="edit"
        courses={courses.map((course) => ({
          id: course.id,
          courseName: course.courseName,
          courseCode: course.courseCode,
        }))}
        initial={{
          id: assignment.id,
          courseId: assignment.courseId,
          title: assignment.title,
          instructions: assignment.instructions,
          assignedOn: assignment.assignedOn,
          dueOn: assignment.dueOn,
          status: assignment.status,
        }}
      />
    </div>
  );
}
