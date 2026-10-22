'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect } from 'react';
import { Search, X } from 'lucide-react';

/**
 * The filter bar for the material browser.
 *
 * Filters are plain URL parameters, so every view is linkable and shareable.
 */
export function MaterialFilters({
  courses,
  academicYears,
  semesters,
  fileTypes,
}: {
  courses: Array<{ id: string; courseName: string; courseCode: string | null }>;
  academicYears: string[];
  semesters: number[];
  fileTypes: string[];
}) {
  const router = useRouter();
  const params = useSearchParams();

  function update(key: string, value: string) {
    const next = new URLSearchParams(params.toString());
    if (value) next.set(key, value);
    else next.delete(key);
    next.delete('page');
    router.push(`/materials?${next.toString()}`);
  }

  // Keep the form in sync with the URL when the user navigates back.
  useEffect(() => {
    // no-op: the form is uncontrolled and re-rendered with the new params
  }, [params]);

  const selectClass = 'cv-input py-1.5 pr-8 text-sm';

  return (
    <form
      action="/materials"
      method="get"
      className="cv-card flex flex-col gap-3 p-3 sm:flex-row sm:flex-wrap sm:items-end"
    >
      <div className="min-w-0 flex-1 sm:min-w-56">
        <label className="cv-label text-xs" htmlFor="q">
          Search
        </label>
        <div className="relative">
          <Search
            size={15}
            className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-faint"
          />
          <input
            id="q"
            name="q"
            type="search"
            defaultValue={params.get('q') ?? ''}
            placeholder="Title, topic, course…"
            className="cv-input py-1.5 pr-3 pl-8 text-sm"
          />
        </div>
      </div>

      <div className="sm:w-52">
        <label className="cv-label text-xs" htmlFor="courseId">
          Course
        </label>
        <select
          id="courseId"
          name="courseId"
          className={selectClass}
          defaultValue={params.get('courseId') ?? ''}
          onChange={(event) => update('courseId', event.target.value)}
        >
          <option value="">All courses</option>
          {courses.map((course) => (
            <option key={course.id} value={course.id}>
              {course.courseCode ? `${course.courseCode} — ` : ''}
              {course.courseName}
            </option>
          ))}
        </select>
      </div>

      <div className="sm:w-36">
        <label className="cv-label text-xs" htmlFor="academicYear">
          Year
        </label>
        <select
          id="academicYear"
          name="academicYear"
          className={selectClass}
          defaultValue={params.get('academicYear') ?? ''}
          onChange={(event) => update('academicYear', event.target.value)}
        >
          <option value="">All years</option>
          {academicYears.map((year) => (
            <option key={year} value={year}>
              {year}
            </option>
          ))}
        </select>
      </div>

      <div className="sm:w-36">
        <label className="cv-label text-xs" htmlFor="semester">
          Semester
        </label>
        <select
          id="semester"
          name="semester"
          className={selectClass}
          defaultValue={params.get('semester') ?? ''}
          onChange={(event) => update('semester', event.target.value)}
        >
          <option value="">All</option>
          {semesters.map((semester) => (
            <option key={semester} value={semester}>
              Semester {semester}
            </option>
          ))}
        </select>
      </div>

      <div className="sm:w-44">
        <label className="cv-label text-xs" htmlFor="fileType">
          File type
        </label>
        <select
          id="fileType"
          name="fileType"
          className={selectClass}
          defaultValue={params.get('fileType') ?? ''}
          onChange={(event) => update('fileType', event.target.value)}
        >
          <option value="">All types</option>
          {fileTypes.map((type) => (
            <option key={type} value={type}>
              {type}
            </option>
          ))}
        </select>
      </div>

      <div className="flex items-center gap-2">
        <button type="submit" className="cv-btn cv-btn-secondary">
          Apply
        </button>
        {params.toString() ? (
          <a href="/materials" className="cv-btn cv-btn-ghost" title="Clear filters">
            <X size={16} />
          </a>
        ) : null}
      </div>
    </form>
  );
}
