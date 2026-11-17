import type { Metadata } from 'next';
import { requirePageActor } from '@/server/auth/guards';
import { listCatalogFilters, listCourses } from '@/server/services/catalog';
import { PageHeader } from '@/components/ui';
import { CourseBrowser } from '@/components/course-browser';
import { CreateCourseForm } from '@/components/admin/courses-actions';

export const metadata: Metadata = { title: 'Courses' };

export default async function CoursesPage({
  searchParams,
}: {
  searchParams: Promise<{ year?: string; semester?: string; q?: string }>;
}) {
  const actor = await requirePageActor();
  const params = await searchParams;
  const [courses, filters] = await Promise.all([listCourses(actor), listCatalogFilters(actor)]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Courses"
        description={`${courses.length} course${courses.length === 1 ? '' : 's'} in the catalogue.`}
        actions={actor.role === 'admin' ? <CreateCourseForm /> : undefined}
      />

      <CourseBrowser
        courses={courses}
        academicYears={filters.academicYears}
        semesters={filters.semesters}
        initialYear={params.year ?? ''}
        initialSemester={params.semester ?? ''}
        initialQuery={params.q ?? ''}
        canCreate={actor.role === 'admin'}
      />
    </div>
  );
}
