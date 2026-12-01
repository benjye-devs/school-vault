import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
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
    <div className="space-y-8">
      <Link
        href={`/assignments/${assignment.id}`}
        className="inline-flex min-h-10 items-center gap-1.5 text-sm text-muted transition hover:text-accent"
      >
        <ArrowLeft size={15} />
        Back to the assignment
      </Link>

      <PageHeader
        eyebrow="Assignments"
        title="Edit assignment"
        description="Update the notice, instructions or deadline. The course cannot be changed after creation."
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
