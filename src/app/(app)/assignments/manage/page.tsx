import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ClipboardList } from 'lucide-react';
import { canManageAssignments, requirePageActor } from '@/server/auth/guards';
import { listAssignments } from '@/server/services/assignments';
import { EmptyState, PageHeader, Pagination, StatusBadge } from '@/components/ui';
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

  const result = await listAssignments(actor, {
    managedOnly: true,
    status: status === 'all' ? undefined : status,
    page,
    pageSize: 30,
  });

  const buildHref = (target: number) => {
    const query = new URLSearchParams();
    query.set('status', status);
    query.set('page', String(target));
    return `/assignments/manage?${query.toString()}`;
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Manage assignments"
        description="Notices for the courses you manage. Drafts are private until published."
        actions={
          <Link href="/assignments/new" className="cv-btn cv-btn-primary">
            New assignment
          </Link>
        }
      />

      <div className="flex flex-wrap items-center gap-2">
        {FILTERS.map((filter) => (
          <Link
            key={filter.value}
            href={`/assignments/manage?status=${filter.value}`}
            className={`cv-btn px-3 py-1.5 text-sm ${
              filter.value === status ? 'cv-btn-primary' : 'cv-btn-secondary'
            }`}
          >
            {filter.label}
          </Link>
        ))}
      </div>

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
                  <th>Attachments</th>
                </tr>
              </thead>
              <tbody>
                {result.items.map((assignment) => (
                  <tr key={assignment.id}>
                    <td data-label="Title">
                      <Link
                        href={`/assignments/${assignment.id}`}
                        className="font-medium text-navy hover:text-accent hover:underline"
                      >
                        {assignment.title}
                      </Link>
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
                    <td data-label="Attachments" className="text-muted">
                      {assignment.attachmentCount}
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
