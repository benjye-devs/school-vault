'use client';

import { useEffect, useMemo, useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { CalendarClock, CalendarX, ClipboardList, RotateCcw, Search } from 'lucide-react';
import type { Assignment } from '@/lib/types';
import { formatDate, semesterLabel } from '@/lib/format';
import { EmptyState, Pagination } from '@/components/ui';

const DEADLINES = [
  { value: 'upcoming', label: 'Upcoming' },
  { value: 'past', label: 'Past' },
  { value: 'all', label: 'All' },
] as const;

/**
 * Assignment lists keep their server-owned filters but apply them immediately
 * and add instant title/course search across the current result page.
 */
export function AssignmentBrowser({
  items,
  courses,
  deadline,
  courseId,
  page,
  pageCount,
  totalAll,
}: {
  items: Assignment[];
  courses: Array<{ id: string; courseName: string; courseCode: string | null }>;
  deadline: string;
  courseId?: string;
  page: number;
  pageCount: number;
  totalAll: number;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [query, setQuery] = useState('');

  function hrefFor(nextDeadline: string, nextCourseId: string | undefined): string {
    const params = new URLSearchParams();
    if (nextCourseId) params.set('courseId', nextCourseId);
    if (nextDeadline !== 'upcoming') params.set('deadline', nextDeadline);
    const suffix = params.toString();
    return suffix ? `/assignments?${suffix}` : '/assignments';
  }

  function update(nextDeadline: string, nextCourseId: string | undefined) {
    startTransition(() => {
      router.push(hrefFor(nextDeadline, nextCourseId), { scroll: false });
    });
  }

  useEffect(() => {
    setQuery('');
  }, [deadline, courseId]);

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return items;
    return items.filter((assignment) =>
      `${assignment.title} ${assignment.instructions} ${assignment.courseName} ${assignment.courseCode ?? ''}`
        .toLowerCase()
        .includes(needle));
  }, [items, query]);

  const isFiltered = Boolean(courseId) || deadline !== 'upcoming';

  return (
    <div className="space-y-5" aria-busy={isPending}>
      <div className="cv-card flex flex-col gap-3 p-3 sm:flex-row sm:flex-wrap sm:items-end">
        <div className="min-w-52 flex-1">
          <label className="cv-label text-xs" htmlFor="assignment-course">
            Course
          </label>
          <select
            id="assignment-course"
            value={courseId ?? ''}
            onChange={(event) => update(deadline, event.target.value || undefined)}
            className="cv-input py-1.5"
          >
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
          <label className="cv-label text-xs" htmlFor="assignment-deadline">
            Deadline
          </label>
          <select
            id="assignment-deadline"
            value={deadline}
            onChange={(event) => update(event.target.value, courseId)}
            className="cv-input py-1.5"
          >
            {DEADLINES.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>

        <div className="min-w-56 flex-1">
          <label className="cv-label text-xs" htmlFor="assignment-search">
            Search this list
          </label>
          <div className="relative">
            <Search
              size={15}
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-faint"
            />
            <input
              id="assignment-search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              type="search"
              placeholder="Title, instruction, course…"
              className="cv-input py-1.5 pl-9 text-sm"
            />
          </div>
        </div>

        {isFiltered || query ? (
          <button
            type="button"
            onClick={() => {
              setQuery('');
              update('upcoming', undefined);
            }}
            className="cv-btn cv-btn-ghost"
          >
            <RotateCcw size={14} />
            Clear
          </button>
        ) : null}

        <span className={`text-xs ${isPending ? 'text-accent' : 'text-faint'}`} aria-live="polite">
          {isPending ? 'Updating…' : `${visible.length} of ${items.length} shown`}
        </span>
      </div>

      {totalAll === 0 ? (
        <EmptyState
          icon={<ClipboardList size={28} />}
          title="No assignments yet"
          description="No assignments have been assigned to your courses yet."
        />
      ) : visible.length === 0 ? (
        <EmptyState
          icon={<CalendarX size={28} />}
          title={query ? 'No matching assignments' : 'Nothing for this filter'}
          description={
            query
              ? `Nothing on this page matches “${query}”. Try a different term.`
              : deadline === 'upcoming'
                ? 'There are no upcoming assignments for this course. Check the Past tab for earlier ones.'
                : 'No assignments match the course and deadline you chose.'
          }
        />
      ) : (
        <>
          <ul className="grid gap-3 md:grid-cols-2">
            {visible.map((assignment) => (
              <li key={assignment.id} className="cv-enter">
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

          <Pagination
            page={page}
            pageCount={pageCount}
            buildHref={(target) => {
              const params = new URLSearchParams();
              if (courseId) params.set('courseId', courseId);
              if (deadline !== 'upcoming') params.set('deadline', deadline);
              params.set('page', String(target));
              return `/assignments?${params.toString()}`;
            }}
          />
        </>
      )}
    </div>
  );
}
