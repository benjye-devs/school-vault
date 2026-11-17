'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { BookOpen, Filter, Folder, X } from 'lucide-react';
import type { Course } from '@/lib/types';
import { semesterLabel } from '@/lib/format';
import { EmptyState } from '@/components/ui';

/**
 * The catalogue is fetched once on the server with the caller's authorisation,
 * then filtered instantly in the browser. The URL is kept in sync with the
 * native History API so a filtered view can still be copied or refreshed.
 */
export function CourseBrowser({
  courses,
  academicYears,
  semesters,
  initialYear,
  initialSemester,
  initialQuery,
  canCreate,
}: {
  courses: Course[];
  academicYears: string[];
  semesters: number[];
  initialYear: string;
  initialSemester: string;
  initialQuery: string;
  canCreate: boolean;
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
      const haystack = [
        course.courseName,
        course.courseCode ?? '',
        course.lecturerName ?? '',
        course.description ?? '',
      ].join(' ').toLowerCase();
      return haystack.includes(needle);
    });
  }, [courses, year, semester, query]);

  const grouped = useMemo(() => {
    const map = new Map<string, Course[]>();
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
      <div className="cv-card flex flex-wrap items-end gap-3 p-3">
        <div className="flex min-w-48 flex-1 items-center gap-2 text-sm text-muted">
          <Filter size={15} className="text-faint" />
          <span>{isFiltered ? `${visible.length} of ${courses.length} courses` : `${courses.length} courses in the catalogue`}</span>
        </div>

        <div className="w-40">
          <label className="cv-label text-xs" htmlFor="course-year">Year</label>
          <select
            id="course-year"
            value={year}
            onChange={(event) => update({ year: event.target.value })}
            className="cv-input py-1.5 text-sm"
          >
            <option value="">All years</option>
            {academicYears.map((item) => <option key={item} value={item}>{item}</option>)}
          </select>
        </div>

        <div className="w-36">
          <label className="cv-label text-xs" htmlFor="course-semester">Semester</label>
          <select
            id="course-semester"
            value={semester}
            onChange={(event) => update({ semester: event.target.value })}
            className="cv-input py-1.5 text-sm"
          >
            <option value="">All</option>
            {semesters.map((value) => <option key={value} value={value}>Semester {value}</option>)}
          </select>
        </div>

        <div className="w-56">
          <label className="cv-label text-xs" htmlFor="course-query">Search</label>
          <input
            id="course-query"
            value={query}
            onChange={(event) => update({ query: event.target.value })}
            type="search"
            placeholder="Course name, code, lecturer"
            className="cv-input py-1.5 text-sm"
          />
        </div>

        {isFiltered ? (
          <button
            type="button"
            onClick={() => update({ year: '', semester: '', query: '' })}
            className="cv-btn cv-btn-ghost"
          >
            <X size={16} />
            Clear
          </button>
        ) : null}
      </div>

      {visible.length === 0 ? (
        <EmptyState
          icon={<BookOpen size={28} />}
          title={courses.length === 0 && canCreate ? 'No courses yet' : 'No courses match'}
          description={
            courses.length === 0 && canCreate
              ? 'Use “Add a course” to create the first one, then assign a representative to upload material for it.'
              : 'Try clearing the filters, or ask an administrator to add the course.'
          }
        />
      ) : (
        grouped.map(([groupYear, list]) => (
          <section key={groupYear}>
            <h2 className="mb-3 text-sm font-semibold tracking-wide text-muted">{groupYear}</h2>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {list.map((course) => (
                <Link
                  key={course.id}
                  href={`/courses/${course.id}`}
                  className="cv-card cv-enter flex flex-col gap-2 p-4 transition hover:border-line-strong hover:shadow-sm"
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="flex min-w-0 items-center gap-2">
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-accent-soft text-accent">
                        <Folder size={16} />
                      </span>
                      <span className="truncate text-[15px] font-medium text-navy">{course.courseName}</span>
                    </span>
                    {course.courseCode ? (
                      <span className="shrink-0 rounded bg-surface-2 px-1.5 py-0.5 font-mono text-[11px] text-muted">
                        {course.courseCode}
                      </span>
                    ) : null}
                  </div>
                  <p className="text-sm text-muted">
                    {semesterLabel(course.semester)}
                    {course.lecturerName ? ` · ${course.lecturerName}` : ''}
                  </p>
                  {course.description ? (
                    <p className="line-clamp-2 text-sm text-muted">{course.description}</p>
                  ) : null}
                  <p className="mt-auto pt-1 text-xs text-faint">
                    {course.materialCount ?? 0} approved material
                    {course.materialCount === 1 ? '' : 's'}
                  </p>
                </Link>
              ))}
            </div>
          </section>
        ))
      )}
    </>
  );
}
