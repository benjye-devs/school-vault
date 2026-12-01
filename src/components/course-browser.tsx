'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { BookOpen, GraduationCap, Search, SlidersHorizontal, Users, X } from 'lucide-react';
import type { CourseOverview, Role } from '@/lib/types';
import { semesterLabel } from '@/lib/format';
import { EmptyState } from '@/components/ui';

/**
 * My Courses is fetched once on the server using the caller's enrolment or
 * assignment scope. Search and filters then run instantly in the browser, and
 * the URL is kept in sync so a filtered view can be copied or refreshed.
 */
export function CourseBrowser({
  courses,
  academicYears,
  semesters,
  initialYear,
  initialSemester,
  initialQuery,
  role,
}: {
  courses: CourseOverview[];
  academicYears: string[];
  semesters: number[];
  initialYear: string;
  initialSemester: string;
  initialQuery: string;
  role: Role;
}) {
  const [year, setYear] = useState(initialYear);
  const [semester, setSemester] = useState(initialSemester);
  const [query, setQuery] = useState(initialQuery);

  useEffect(() => {
    const onPopState = () => {
      const params = new URLSearchParams(window.location.search);
      setYear(params.get('year') ?? '');
      setSemester(params.get('semester') ?? '');
      setQuery(params.get('q') ?? '');
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return courses.filter((course) => {
      if (year && course.academicYear !== year) return false;
      if (semester && String(course.semester) !== semester) return false;
      if (!needle) return true;
      // Title and code are the required search fields; lecturer and summary
      // remain searchable because they are already on the card.
      return [course.courseName, course.courseCode ?? '', course.lecturerName ?? '']
        .join(' ')
        .toLowerCase()
        .includes(needle);
    });
  }, [courses, year, semester, query]);

  const grouped = useMemo(() => {
    const map = new Map<string, CourseOverview[]>();
    for (const course of visible) {
      const list = map.get(course.academicYear) ?? [];
      list.push(course);
      map.set(course.academicYear, list);
    }
    return [...map.entries()].sort(([a], [b]) => b.localeCompare(a));
  }, [visible]);

  const isFiltered = Boolean(year || semester || query.trim());

  function update(next: { year?: string; semester?: string; query?: string }) {
    const nextYear = next.year ?? year;
    const nextSemester = next.semester ?? semester;
    const nextQuery = next.query ?? query;
    setYear(nextYear);
    setSemester(nextSemester);
    setQuery(nextQuery);

    const params = new URLSearchParams();
    if (nextYear) params.set('year', nextYear);
    if (nextSemester) params.set('semester', nextSemester);
    if (nextQuery.trim()) params.set('q', nextQuery.trim());
    const suffix = params.toString();
    window.history.replaceState(null, '', suffix ? `/courses?${suffix}` : '/courses');
  }

  return (
    <>
      <section className="cv-card cv-enter p-3 sm:p-4" aria-label="Course filters">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-end">
          <div className="min-w-0 flex-1">
            <label className="cv-label text-xs" htmlFor="course-query">
              Search courses
            </label>
            <div className="relative mt-1">
              <Search
                size={16}
                aria-hidden
                className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-faint"
              />
              <input
                id="course-query"
                value={query}
                onChange={(event) => update({ query: event.target.value })}
                type="search"
                placeholder="Search by course title or code"
                className="cv-input py-2 pl-9 text-sm"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:flex sm:flex-wrap">
            <div className="min-w-36">
              <label className="cv-label text-xs" htmlFor="course-year">
                Academic year
              </label>
              <select
                id="course-year"
                value={year}
                onChange={(event) => update({ year: event.target.value })}
                className="cv-input mt-1 py-2 text-sm"
              >
                <option value="">All years</option>
                {academicYears.map((item) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </select>
            </div>

            <div className="min-w-36">
              <label className="cv-label text-xs" htmlFor="course-semester">
                Semester
              </label>
              <select
                id="course-semester"
                value={semester}
                onChange={(event) => update({ semester: event.target.value })}
                className="cv-input mt-1 py-2 text-sm"
              >
                <option value="">All semesters</option>
                {semesters.map((value) => (
                  <option key={value} value={value}>
                    {semesterLabel(value)}
                  </option>
                ))}
              </select>
            </div>

            {isFiltered ? (
              <button
                type="button"
                onClick={() => update({ year: '', semester: '', query: '' })}
                className="cv-btn cv-btn-ghost self-end"
              >
                <X size={16} />
                Clear
              </button>
            ) : null}
          </div>
        </div>

        <p className="mt-3 flex items-center gap-2 text-xs text-muted" aria-live="polite">
          <SlidersHorizontal size={14} aria-hidden />
          {isFiltered
            ? `Showing ${visible.length} of ${courses.length} courses`
            : `${courses.length} course${courses.length === 1 ? '' : 's'}`}
        </p>
      </section>

      {visible.length === 0 ? (
        <EmptyState
          icon={<BookOpen size={28} />}
          title={courses.length === 0 ? 'No courses on your list yet' : 'No courses match'}
          description={
            courses.length === 0
              ? role === 'admin'
                ? 'Create a course to start building the catalogue, then assign a representative to manage its material.'
                : role === 'course_rep'
                  ? 'You will see courses here once an administrator assigns you as their representative.'
                  : 'You will see courses here once an administrator enrols you. Check the dashboard if you expect a course to be available.'
              : 'Try a different title or code, or clear the academic year and semester filters.'
          }
        />
      ) : (
        grouped.map(([groupYear, list]) => (
          <section key={groupYear} className="space-y-3">
            <h2 className="text-sm font-semibold tracking-wide text-muted">{groupYear}</h2>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {list.map((course) => (
                <Link
                  key={course.id}
                  href={`/courses/${course.id}`}
                  className="cv-card cv-enter group flex min-w-0 flex-col gap-4 p-5 transition duration-200 hover:-translate-y-0.5 hover:border-accent/20 hover:shadow-md"
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent">
                      <GraduationCap size={18} aria-hidden />
                    </span>
                    {course.status === 'archived' ? (
                      <span className="rounded bg-surface-2 px-2 py-0.5 text-[11px] font-medium text-muted">
                        Archived
                      </span>
                    ) : course.courseCode ? (
                      <span className="rounded bg-surface-2 px-2 py-0.5 font-mono text-[11px] text-muted">
                        {course.courseCode}
                      </span>
                    ) : null}
                  </div>

                  <div className="min-w-0">
                    <h3 className="truncate text-[15px] font-semibold text-navy group-hover:text-accent-hover">
                      {course.courseName}
                    </h3>
                    {course.courseCode && course.status === 'archived' ? (
                      <p className="mt-0.5 font-mono text-[11px] text-faint">{course.courseCode}</p>
                    ) : null}
                  </div>

                  <dl className="grid grid-cols-2 gap-2 text-xs">
                    <div>
                      <dt className="text-faint">Academic year</dt>
                      <dd className="mt-0.5 font-medium text-ink">{course.academicYear}</dd>
                    </div>
                    <div>
                      <dt className="text-faint">Semester</dt>
                      <dd className="mt-0.5 font-medium text-ink">{semesterLabel(course.semester)}</dd>
                    </div>
                  </dl>

                  {course.description ? (
                    <p className="line-clamp-2 text-sm text-muted">{course.description}</p>
                  ) : null}

                  <div className="mt-auto space-y-1 border-t border-line pt-3 text-xs text-muted">
                    {course.lecturerName ? (
                      <p className="truncate">Lecturer: {course.lecturerName}</p>
                    ) : null}
                    {course.representativeNames.length > 0 ? (
                      <p className="flex items-center gap-1.5 truncate">
                        <Users size={13} aria-hidden />
                        {course.representativeNames.join(', ')}
                      </p>
                    ) : null}
                    <p>
                      {course.materialCount ?? 0} approved material
                      {course.materialCount === 1 ? '' : 's'}
                    </p>
                  </div>
                </Link>
              ))}
            </div>
          </section>
        ))
      )}
    </>
  );
}
