import type { Metadata } from 'next';
import Link from 'next/link';
import { requirePageActor } from '@/server/auth/guards';
import { listAssignments } from '@/server/services/assignments';
import { listCourses } from '@/server/services/catalog';
import { PageHeader } from '@/components/ui';
import { AssignmentBrowser } from '@/components/assignment-browser';

export const metadata: Metadata = { title: 'Assignments' };

type Deadline = 'upcoming' | 'past' | 'all';

function normaliseDeadline(value: string | undefined): Deadline {
  if (value === 'past' || value === 'all' || value === 'upcoming') return value;
  return 'upcoming';
}

export default async function AssignmentsPage({
  searchParams,
}: {
  searchParams: Promise<{ courseId?: string; deadline?: string; page?: string }>;
}) {
  const actor = await requirePageActor();
  const params = await searchParams;

  const deadline = normaliseDeadline(params.deadline);
  const courseId = params.courseId || undefined;
  const page = Number.parseInt(params.page ?? '1', 10) || 1;

  const [all, courses, filtered] = await Promise.all([
    listAssignments(actor, { pageSize: 1 }),
    listCourses(actor, { includeArchived: false }),
    listAssignments(actor, { courseId, deadline, page, pageSize: 20 }),
  ]);

  const manager = actor.role === 'admin' || actor.role === 'course_rep';

  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow="Academics"
        title="Assignments"
        description="Notices, instructions, deadlines and reference files for your courses. Submissions and grading are not part of this version."
        actions={
          manager ? (
            <>
              <Link href="/assignments/manage" className="cv-btn cv-btn-secondary">
                Manage assignments
              </Link>
              <Link href="/assignments/new" className="cv-btn cv-btn-primary">
                New assignment
              </Link>
            </>
          ) : null
        }
      />

      <AssignmentBrowser
        items={filtered.items}
        courses={courses}
        deadline={deadline}
        courseId={courseId}
        page={filtered.page}
        pageCount={filtered.pageCount}
        totalAll={all.total}
      />
    </div>
  );
}
