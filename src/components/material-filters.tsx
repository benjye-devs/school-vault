'use client';

import { useCallback, useEffect, useState, useTransition } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Search, X } from 'lucide-react';
import { fileTypeLabel } from '@/lib/format';

/**
 * The filter bar for the material browser.
 *
 * Every change is a URL parameter, so views stay linkable. Selects apply
 * immediately and the text search is debounced, with a visible pending state
 * while the server re-renders the authorised result set.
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
  const [isPending, startTransition] = useTransition();
  const [query, setQuery] = useState(params.get('q') ?? '');

  useEffect(() => {
    setQuery(params.get('q') ?? '');
  }, [params]);

  const update = useCallback((key: string, value: string) => {
    const next = new URLSearchParams(params.toString());
    if (value) next.set(key, value);
    else next.delete(key);
    next.delete('page');
    const suffix = next.toString();
    startTransition(() => {
      router.push(suffix ? `/materials?${suffix}` : '/materials', { scroll: false });
    });
  }, [params, router]);

  useEffect(() => {
    if (query === (params.get('q') ?? '')) return;
    const timer = window.setTimeout(() => update('q', query), 300);
    return () => window.clearTimeout(timer);
  }, [params, query, update]);

  const selectClass = 'cv-input py-1.5 pr-8 text-sm';

  return (
    <form
      onSubmit={(event) => event.preventDefault()}
      aria-busy={isPending}
      className="cv-card flex flex-col gap-3 p-4 sm:flex-row sm:flex-wrap sm:items-end sm:p-5"
    >
      <div className="min-w-0 flex-1 sm:min-w-56">
        <label className="cv-label text-xs" htmlFor="q">Search</label>
        <div className="relative">
          <Search size={15} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-faint" />
          <input
            id="q"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            type="search"
            placeholder="Title, topic, course…"
            className="cv-input py-1.5 pr-3 pl-8 text-sm"
          />
        </div>
      </div>

      <div className="sm:w-52">
        <label className="cv-label text-xs" htmlFor="courseId">Course</label>
        <select
          id="courseId"
          value={params.get('courseId') ?? ''}
          onChange={(event) => update('courseId', event.target.value)}
          className={selectClass}
        >
          <option value="">All courses</option>
          {courses.map((course) => (
            <option key={course.id} value={course.id}>
              {course.courseCode ? `${course.courseCode} — ` : ''}{course.courseName}
            </option>
          ))}
        </select>
      </div>

      <div className="sm:w-36">
        <label className="cv-label text-xs" htmlFor="academicYear">Year</label>
        <select
          id="academicYear"
          value={params.get('academicYear') ?? ''}
          onChange={(event) => update('academicYear', event.target.value)}
          className={selectClass}
        >
          <option value="">All years</option>
          {academicYears.map((year) => <option key={year} value={year}>{year}</option>)}
        </select>
      </div>

      <div className="sm:w-36">
        <label className="cv-label text-xs" htmlFor="semester">Semester</label>
        <select
          id="semester"
          value={params.get('semester') ?? ''}
          onChange={(event) => update('semester', event.target.value)}
          className={selectClass}
        >
          <option value="">All</option>
          {semesters.map((semester) => <option key={semester} value={semester}>Semester {semester}</option>)}
        </select>
      </div>

      <div className="w-full sm:order-last sm:w-auto sm:flex-1 sm:basis-full">
        <span className="cv-label text-xs" id="file-type-label">File type</span>
        <div className="flex flex-wrap gap-1.5" role="group" aria-labelledby="file-type-label">
          {[{ value: '', label: 'All types' }, ...fileTypes.map((type) => ({ value: type, label: fileTypeLabel(type) }))].map(
            (chip) => {
              const active = (params.get('fileType') ?? '') === chip.value;
              return (
                <button
                  key={chip.value || 'all'}
                  type="button"
                  onClick={() => update('fileType', chip.value)}
                  aria-pressed={active}
                  className={`rounded-full px-3 py-1.5 text-xs font-medium transition-colors ${
                    active
                      ? 'bg-accent text-white shadow-sm hover:bg-accent-hover'
                      : 'bg-surface-2 text-muted hover:bg-accent-soft hover:text-accent-hover'
                  }`}
                >
                  {chip.label}
                </button>
              );
            },
          )}
        </div>
      </div>

      <div className="flex items-center gap-2">
        <span className={`text-xs ${isPending ? 'text-accent' : 'text-faint'}`} aria-live="polite">
          {isPending ? 'Updating…' : 'Live'}
        </span>
        {params.toString() ? (
          <button
            type="button"
            onClick={() => {
              setQuery('');
              startTransition(() => router.push('/materials', { scroll: false }));
            }}
            className="cv-btn cv-btn-ghost"
            title="Clear filters"
          >
            <X size={16} />
          </button>
        ) : null}
      </div>
    </form>
  );
}
