import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ArrowUpRight, ClipboardList, Pencil } from 'lucide-react';
import { canManageAssignments, requirePageActor } from '@/server/auth/guards';
import { listAssignments } from '@/server/services/assignments';
import { EmptyState, PageHeader, Pagination, StatTile, StatusBadge } from '@/components/ui';
import { QueueFilters } from '@/components/queue-filters';
import { formatDate } from '@/lib/format';
import type { AssignmentStatus } from '@/lib/types';

export const metadata: Metadata = { title: 'Manage assignments' };

const FILTERS: Array<{ value: AssignmentStatus | 'all'; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'draft', label: 'Drafts' },
  { value: 'published', label: 'Published' },
  { value: 'archived', label: 'Archived' },
];

function normaliseStatus(value: string | undefined): AssignmentStatus | 'all' {
  if (value === 'draft' || value === 'published' || value === 'archived') return value;
  return 'all';
}

export default async function ManageAssignmentsPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; page?: string }>;
}) {
  const actor = await requirePageActor();
  if (!canManageAssignments(actor)) redirect('/assignments');

  const params = await searchParams;
  const status = normaliseStatus(params.status);
  const page = Number.parseInt(params.page ?? '1', 10) || 1;

  const [result, draftCount, publishedCount, archivedCount] = await Promise.all([
    listAssignments(actor, {
      managedOnly: true,
      status: status === 'all' ? undefined : status,
      page,
      pageSize: 30,
    }),
    listAssignments(actor, { managedOnly: true, status: 'draft', pageSize: 1 }),
    listAssignments(actor, { managedOnly: true, status: 'published', pageSize: 1 }),
    listAssignments(actor, { managedOnly: true, status: 'archived', pageSize: 1 }),
  ]);

  const buildHref = (target: number) => {
    const query = new URLSearchParams();
    query.set('status', status);
    query.set('page', String(target));
    return `/assignments/manage?${query.toString()}`;
  };

  return (
    <div className="space-y-6 sm:space-y-8">
      <PageHeader
        title="Manage assignments"
        description="Notices for the courses you manage. Drafts are private until published; archived notices keep their history without appearing to students."
        actions={
          <Link href="/assignments/new" className="cv-btn cv-btn-primary">
            New assignment
          </Link>
        }
      />

      <section className="grid gap-3 sm:grid-cols-3" aria-label="Assignment overview">
        <StatTile label="Drafts" value={draftCount.total} hint="Private to managers" />
        <StatTile label="Published" value={publishedCount.total} hint="Visible to students" />
        <StatTile label="Archived" value={archivedCount.total} hint="Hidden from students" />
      </section>

      <QueueFilters
        basePath="/assignments/manage"
        status={status}
        statuses={FILTERS}
        alwaysShowSearch={false}
      />

      {result.items.length === 0 ? (
        <EmptyState
          icon={<ClipboardList size={28} />}
          title={status === 'all' ? 'No assignments yet' : `No ${status} assignments`}
          description={
            status === 'all'
              ? 'Create the first notice for one of your courses.'
              : 'Try another filter, or create a new assignment.'
          }
          action={
            <Link href="/assignments/new" className="cv-btn cv-btn-primary">
              New assignment
            </Link>
          }
        />
      ) : (
        <>
          <div className="cv-card overflow-x-auto">
            <table className="cv-table">
              <thead>
                <tr>
                  <th>Title</th>
                  <th>Course</th>
                  <th>Deadline</th>
                  <th>Status</th>
                  <th>Files</th>
                  <th>
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {result.items.map((assignment) => (
                  <tr key={assignment.id}>
                    <td data-label="Title">
                      <Link
                        href={`/assignments/${assignment.id}`}
                        className="font-medium break-words text-navy hover:text-accent hover:underline"
                      >
                        {assignment.title}
                      </Link>
                      <span className="mt-1 block text-xs text-muted">{assignment.instructions}</span>
                    </td>
                    <td data-label="Course" className="text-muted">
                      {assignment.courseName}
                      {assignment.courseCode ? (
                        <span className="block text-xs text-faint">{assignment.courseCode}</span>
                      ) : null}
                    </td>
                    <td data-label="Deadline" className="whitespace-nowrap text-muted">
                      {formatDate(assignment.dueOn)}
                      {assignment.isOverdue ? (
                        <span className="block text-xs text-warn">Past due</span>
                      ) : null}
                    </td>
                    <td data-label="Status">
                      <StatusBadge status={assignment.status} />
                    </td>
                    <td data-label="Files" className="text-muted">
                      {assignment.attachmentCount}
                    </td>
                    <td data-label="Actions">
                      <div className="flex flex-wrap gap-2">
                        <Link
                          href={`/assignments/${assignment.id}`}
                          className="cv-btn cv-btn-ghost px-2 py-1 text-xs"
                        >
                          Open
                          <ArrowUpRight size={13} />
                        </Link>
                        <Link
                          href={`/assignments/${assignment.id}/edit`}
                          className="cv-btn cv-btn-secondary px-2 py-1 text-xs"
                        >
                          <Pencil size={13} />
                          Edit
                        </Link>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <Pagination page={result.page} pageCount={result.pageCount} buildHref={buildHref} />
        </>
      )}
    </div>
  );
}
