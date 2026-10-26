import type { Metadata } from 'next';
import Link from 'next/link';
import { CalendarClock, CalendarX, ClipboardList } from 'lucide-react';
import { requirePageActor } from '@/server/auth/guards';
import { listAssignments } from '@/server/services/assignments';
import { listCourses } from '@/server/services/catalog';
import { EmptyState, PageHeader, Pagination } from '@/components/ui';
import { formatDate, semesterLabel } from '@/lib/format';

export const metadata: Metadata = { title: 'Assignments' };

const DEADLINES = [
  { value: 'upcoming', label: 'Upcoming' },
  { value: 'past', label: 'Past' },
  { value: 'all', label: 'All' },
] as const;

type Deadline = (typeof DEADLINES)[number]['value'];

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
    listAssignments(actor, {
      courseId,
      deadline,
      page,
      pageSize: 20,
    }),
  ]);

  const manager = actor.role === 'admin' || actor.role === 'course_rep';
  const hasFilters = Boolean(courseId) || deadline !== 'upcoming';

  const buildHref = (target: number) => {
    const query = new URLSearchParams();
    if (courseId) query.set('courseId', courseId);
    query.set('deadline', deadline);
    query.set('page', String(target));
    return `/assignments?${query.toString()}`;
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Assignments"
        description="Notices, instructions and deadlines set for your courses. Nothing is submitted here."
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

      <form action="/assignments" method="get" className="cv-card flex flex-wrap items-end gap-3 p-3">
        <div className="min-w-52 flex-1">
          <label className="cv-label text-xs" htmlFor="courseId">
            Course
          </label>
          <select id="courseId" name="courseId" defaultValue={courseId ?? ''} className="cv-input py-1.5">
            <option value="">All courses</option>
            {courses.map((course) => (
              <option key={course.id} value={course.id}>
                {course.courseName}
                {course.courseCode ? ` (${course.courseCode})` : ''}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="cv-label text-xs" htmlFor="deadline">
            Deadline
          </label>
          <select id="deadline" name="deadline" defaultValue={deadline} className="cv-input py-1.5">
            {DEADLINES.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>
        <button type="submit" className="cv-btn cv-btn-secondary">
          Filter
        </button>
        {hasFilters ? (
          <Link href="/assignments" className="cv-btn cv-btn-ghost">
            Clear
          </Link>
        ) : null}
      </form>

      {all.total === 0 ? (
        <EmptyState
          icon={<ClipboardList size={28} />}
          title="No assignments yet"
          description="No assignments have been assigned to your courses yet."
        />
      ) : filtered.items.length === 0 ? (
        <EmptyState
          icon={<CalendarX size={28} />}
          title="Nothing for this filter"
          description={
            deadline === 'upcoming'
              ? 'There are no upcoming assignments for this course. Check the Past tab for earlier ones.'
              : 'No assignments match the course and deadline you chose.'
          }
        />
      ) : (
        <>
          <ul className="grid gap-3 md:grid-cols-2">
            {filtered.items.map((assignment) => (
              <li key={assignment.id}>
                <Link
                  href={`/assignments/${assignment.id}`}
                  className="cv-card flex h-full flex-col gap-2 p-5 transition-colors hover:bg-surface"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <span className="text-xs font-medium uppercase tracking-wide text-muted">
                      {assignment.courseName}
                      {assignment.courseCode ? ` · ${assignment.courseCode}` : ''}
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ${
                        assignment.isOverdue ? 'bg-warn-soft text-warn' : 'bg-accent-soft text-accent-hover'
                      }`}
                    >
                      <CalendarClock size={12} />
                      {assignment.isOverdue ? 'Past due' : 'Due'} {formatDate(assignment.dueOn)}
                    </span>
                  </div>

                  <p className="font-medium text-navy">{assignment.title}</p>
                  <p className="line-clamp-2 text-sm text-muted">{assignment.instructions}</p>

                  <div className="mt-auto flex flex-wrap items-center gap-x-3 pt-1 text-xs text-faint">
                    <span>{semesterLabel(assignment.semester)}</span>
                    <span>{assignment.academicYear}</span>
                    {assignment.attachmentCount > 0 ? (
                      <span>
                        {assignment.attachmentCount} attachment
                        {assignment.attachmentCount === 1 ? '' : 's'}
                      </span>
                    ) : null}
                    {assignment.status !== 'published' ? (
                      <span className="font-medium text-warn">{assignment.status}</span>
                    ) : null}
                  </div>
                </Link>
              </li>
            ))}
          </ul>

          <Pagination page={filtered.page} pageCount={filtered.pageCount} buildHref={buildHref} />
        </>
      )}
    </div>
  );
}
