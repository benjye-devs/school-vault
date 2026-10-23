import type { Metadata } from 'next';
import Link from 'next/link';
import { BookOpen, Filter, Folder } from 'lucide-react';
import { requirePageActor } from '@/server/auth/guards';
import { listCatalogFilters, listCourses } from '@/server/services/catalog';
import { EmptyState, PageHeader } from '@/components/ui';
import { CreateCourseForm } from '@/components/admin/courses-actions';
import { semesterLabel } from '@/lib/format';

export const metadata: Metadata = { title: 'Courses' };

export default async function CoursesPage({
  searchParams,
}: {
  searchParams: Promise<{ year?: string; semester?: string; q?: string }>;
}) {
  const actor = await requirePageActor();
  const params = await searchParams;

  const [courses, filters] = await Promise.all([listCourses(actor), listCatalogFilters(actor)]);

  const term = params.year ?? '';
  const semester = params.semester ?? '';

  const visible = courses.filter((course) => {
    if (term && course.academicYear !== term) return false;
    if (semester && String(course.semester) !== semester) return false;
    if (params.q) {
      const needle = params.q.toLowerCase();
      const haystack = `${course.courseName} ${course.courseCode ?? ''} ${course.lecturerName ?? ''} ${course.description ?? ''}`.toLowerCase();
      if (!haystack.includes(needle)) return false;
    }
    return true;
  });

  // Group by academic year, newest first.
  const grouped = new Map<string, typeof visible>();
  for (const course of visible) {
    const list = grouped.get(course.academicYear) ?? [];
    list.push(course);
    grouped.set(course.academicYear, list);
  }
  const years = [...grouped.entries()].sort((a, b) => b[0].localeCompare(a[0]));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Courses"
        description={`${courses.length} course${courses.length === 1 ? '' : 's'} in the catalogue.`}
        actions={actor.role === 'admin' ? <CreateCourseForm /> : undefined}
      />

      <form action="/courses" method="get" className="cv-card flex flex-wrap items-end gap-3 p-3">
        <div className="flex min-w-48 flex-1 items-center gap-2 text-sm text-muted">
          <Filter size={15} className="text-faint" />
          <span>Filter the catalogue</span>
        </div>

        <div className="w-40">
          <label className="cv-label text-xs" htmlFor="year">
            Year
          </label>
          <select id="year" name="year" className="cv-input py-1.5 text-sm" defaultValue={term}>
            <option value="">All years</option>
            {filters.academicYears.map((year) => (
              <option key={year} value={year}>
                {year}
              </option>
            ))}
          </select>
        </div>

        <div className="w-36">
          <label className="cv-label text-xs" htmlFor="semester">
            Semester
          </label>
          <select
            id="semester"
            name="semester"
            className="cv-input py-1.5 text-sm"
            defaultValue={semester}
          >
            <option value="">All</option>
            {filters.semesters.map((value) => (
              <option key={value} value={value}>
                Semester {value}
              </option>
            ))}
          </select>
        </div>

        <div className="w-56">
          <label className="cv-label text-xs" htmlFor="q">
            Search
          </label>
          <input
            id="q"
            name="q"
            type="search"
            defaultValue={params.q ?? ''}
            placeholder="Course name, code, lecturer"
            className="cv-input py-1.5 text-sm"
          />
        </div>

        <button type="submit" className="cv-btn cv-btn-secondary">
          Apply
        </button>
        {term || semester || params.q ? (
          <a href="/courses" className="cv-btn cv-btn-ghost">
            Clear
          </a>
        ) : null}
      </form>

      {visible.length === 0 ? (
        <EmptyState
          icon={<BookOpen size={28} />}
          title={courses.length === 0 && actor.role === 'admin' ? 'No courses yet' : 'No courses match'}
          description={
            courses.length === 0 && actor.role === 'admin'
              ? 'Use “Add a course” to create the first one, then assign a representative to upload material for it.'
              : 'Try clearing the filters, or ask an administrator to add the course.'
          }
        />
      ) : (
        years.map(([year, list]) => (
          <section key={year}>
            <h2 className="mb-3 text-sm font-semibold tracking-wide text-muted">{year}</h2>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {list.map((course) => (
                <Link
                  key={course.id}
                  href={`/courses/${course.id}`}
                  className="cv-card flex flex-col gap-2 p-4 transition-colors hover:border-line-strong"
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="flex min-w-0 items-center gap-2">
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-accent-soft text-accent">
                        <Folder size={16} />
                      </span>
                      <span className="truncate text-[15px] font-medium text-navy">
                        {course.courseName}
                      </span>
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
    </div>
  );
}
