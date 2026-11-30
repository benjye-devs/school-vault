'use client';

import { useEffect, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { RotateCcw } from 'lucide-react';
import { semesterLabel } from '@/lib/format';

interface FilterState {
  days: number;
  academicYear: string;
  semester: number | '';
}

/**
 * The dashboard period controls apply as soon as a select changes. The URL is
 * still the single source of truth, so the chosen period can be bookmarked and
 * the server keeps doing the scoped, authorised aggregation.
 */
export function DashboardFilters({
  days,
  academicYear,
  semester,
  academicYears,
  semesters,
}: {
  days: number;
  academicYear?: string;
  semester?: number;
  academicYears: string[];
  semesters: number[];
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [selected, setSelected] = useState<FilterState>({
    days,
    academicYear: academicYear ?? '',
    semester: semester ?? '',
  });

  useEffect(() => {
    setSelected({
      days,
      academicYear: academicYear ?? '',
      semester: semester ?? '',
    });
  }, [days, academicYear, semester]);

  function hrefFor(state: FilterState): string {
    const params = new URLSearchParams();
    if (state.days !== 90) params.set('days', String(state.days));
    if (state.academicYear) params.set('academicYear', state.academicYear);
    if (state.semester !== '') params.set('semester', String(state.semester));
    const query = params.toString();
    return query ? `/dashboard?${query}` : '/dashboard';
  }

  function update(patch: Partial<FilterState>) {
    const next = { ...selected, ...patch };
    setSelected(next);
    startTransition(() => {
      router.replace(hrefFor(next), { scroll: false });
    });
  }

  const isFiltered = selected.days !== 90 || selected.academicYear !== '' || selected.semester !== '';

  return (
    <div
      aria-busy={isPending}
      className="flex flex-wrap items-end gap-2 rounded-lg border border-line bg-surface p-2 transition-opacity data-[busy=true]:opacity-70"
      data-busy={isPending}
    >
      <label className="text-xs text-muted">
        Date range
        <select
          value={selected.days}
          onChange={(event) => update({ days: Number(event.target.value) })}
          className="ml-2 rounded-md border border-line-strong bg-surface px-2 py-1.5 text-xs text-navy"
        >
          <option value={30}>30 days</option>
          <option value={90}>90 days</option>
          <option value={180}>180 days</option>
        </select>
      </label>

      <label className="text-xs text-muted">
        Academic year
        <select
          value={selected.academicYear}
          onChange={(event) => update({ academicYear: event.target.value })}
          className="ml-2 max-w-36 rounded-md border border-line-strong bg-surface px-2 py-1.5 text-xs text-navy"
        >
          <option value="">All years</option>
          {academicYears.map((year) => <option key={year} value={year}>{year}</option>)}
        </select>
      </label>

      <label className="text-xs text-muted">
        Semester
        <select
          value={selected.semester}
          onChange={(event) => update({
            semester: event.target.value === '' ? '' : Number(event.target.value),
          })}
          className="ml-2 rounded-md border border-line-strong bg-surface px-2 py-1.5 text-xs text-navy"
        >
          <option value="">All</option>
          {semesters.map((item) => <option key={item} value={item}>{semesterLabel(item)}</option>)}
        </select>
      </label>

      {isFiltered ? (
        <button
          type="button"
          onClick={() => update({ days: 90, academicYear: '', semester: '' })}
          className="inline-flex items-center gap-1 rounded-md px-2 py-1.5 text-xs font-medium text-muted transition hover:bg-surface hover:text-navy"
        >
          <RotateCcw size={12} />
          Reset
        </button>
      ) : null}

      <span className={`ml-auto text-xs ${isPending ? 'text-accent' : 'text-faint'}`} aria-live="polite">
        {isPending ? 'Updating…' : 'Applied automatically'}
      </span>
    </div>
  );
}
