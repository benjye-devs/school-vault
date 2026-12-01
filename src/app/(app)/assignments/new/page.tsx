import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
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
    <div className="space-y-8">
      <Link
        href="/assignments/manage"
        className="inline-flex min-h-10 items-center gap-1.5 text-sm text-muted transition hover:text-accent"
      >
        <ArrowLeft size={15} />
        Manage assignments
      </Link>

      <PageHeader
        eyebrow="Assignments"
        title="New assignment"
        description="Set a notice for one of your courses. Save it as a draft first, then publish it when the instructions are ready."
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
