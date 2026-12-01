'use client';

import { useEffect, useMemo, useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ArrowUpRight,
  CalendarClock,
  CalendarX,
  ClipboardList,
  FileText,
  RotateCcw,
  Search,
} from 'lucide-react';
import type { Assignment } from '@/lib/types';
import { formatDate, semesterLabel } from '@/lib/format';
import { Badge, EmptyState, Pagination, StatusBadge } from '@/components/ui';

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
      <section className="cv-card space-y-4 p-4 sm:p-5" aria-label="Assignment filters">
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-[minmax(0,1fr)_minmax(0,12rem)_minmax(0,1fr)_auto_auto] xl:items-end">
          <div className="min-w-0">
            <label className="cv-label text-xs" htmlFor="assignment-course">
              Course
            </label>
            <select
              id="assignment-course"
              value={courseId ?? ''}
              onChange={(event) => update(deadline, event.target.value || undefined)}
              className="cv-input py-1.5"
              disabled={isPending}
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

          <div className="min-w-0">
            <label className="cv-label text-xs" htmlFor="assignment-deadline">
              Deadline
            </label>
            <select
              id="assignment-deadline"
              value={deadline}
              onChange={(event) => update(event.target.value, courseId)}
              className="cv-input py-1.5"
              disabled={isPending}
            >
              {DEADLINES.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>

          <div className="min-w-0">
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
              className="cv-btn cv-btn-ghost self-end"
            >
              <RotateCcw size={14} />
              Clear
            </button>
          ) : null}

          <span
            className={`self-end text-xs ${isPending ? 'text-accent' : 'text-faint'}`}
            aria-live="polite"
          >
            {isPending ? 'Updating…' : `${visible.length} of ${items.length} shown`}
          </span>
        </div>
        <p className="text-xs text-faint">Sorted by deadline. Open a notice for the full instructions.</p>
      </section>

      {totalAll === 0 ? (
        <EmptyState
          icon={<ClipboardList size={28} />}
          title="No assignments yet"
          description="No assignments have been set for your courses yet."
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
          action={
            isFiltered || query ? (
              <button
                type="button"
                className="cv-btn cv-btn-secondary"
                onClick={() => {
                  setQuery('');
                  update('upcoming', undefined);
                }}
              >
                <RotateCcw size={14} />
                Clear filters
              </button>
            ) : undefined
          }
        />
      ) : (
        <>
          <ul className="grid gap-3 md:grid-cols-2">
            {visible.map((assignment) => (
              <li key={assignment.id} className="cv-enter">
                <Link
                  href={`/assignments/${assignment.id}`}
                  className="cv-card flex h-full flex-col gap-3 rounded-2xl p-5 transition duration-200 hover:-translate-y-0.5 hover:border-accent/25 hover:shadow-md"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <span className="min-w-0 break-words text-xs font-medium uppercase tracking-wide text-muted">
                      {assignment.courseName}
                      {assignment.courseCode ? ` · ${assignment.courseCode}` : ''}
                    </span>
                    <span
                      className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-1 text-xs font-medium ${
                        assignment.isOverdue
                          ? 'bg-warn-soft text-warn'
                          : 'bg-accent-soft text-accent-hover'
                      }`}
                    >
                      <CalendarClock size={12} />
                      {assignment.isOverdue ? 'Past due' : 'Due'} {formatDate(assignment.dueOn)}
                    </span>
                  </div>

                  <div className="min-w-0">
                    <p className="break-words text-base font-semibold text-navy">{assignment.title}</p>
                    <p className="mt-1 line-clamp-2 text-sm leading-6 text-muted">
                      {assignment.instructions}
                    </p>
                  </div>

                  <div className="mt-auto flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-line pt-3 text-xs text-faint">
                    <span>{semesterLabel(assignment.semester)}</span>
                    <span>{assignment.academicYear}</span>
                    {assignment.attachmentCount > 0 ? (
                      <span className="inline-flex items-center gap-1">
                        <FileText size={12} />
                        {assignment.attachmentCount}{' '}
                        {assignment.attachmentCount === 1 ? 'file' : 'files'}
                      </span>
                    ) : null}
                    {assignment.status !== 'published' ? (
                      <StatusBadge status={assignment.status} />
                    ) : (
                      <Badge tone="neutral">Notice only</Badge>
                    )}
                    <span className="ml-auto inline-flex items-center gap-1 font-medium text-accent">
                      Open
                      <ArrowUpRight size={13} />
                    </span>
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
