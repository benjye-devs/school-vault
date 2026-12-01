import type { Metadata } from 'next';
import { Suspense } from 'react';
import { SearchX } from 'lucide-react';
import { requirePageActor } from '@/server/auth/guards';
import { listMaterials } from '@/server/services/materials';
import { listCatalogFilters, listCourses } from '@/server/services/catalog';
import { EmptyState, PageHeader, Pagination } from '@/components/ui';
import { MaterialList } from '@/components/material-card';
import { MaterialFilters } from '@/components/material-filters';

export const metadata: Metadata = { title: 'Browse materials' };

interface SearchParams {
  q?: string;
  courseId?: string;
  academicYear?: string;
  semester?: string;
  fileType?: string;
  page?: string;
}

export default async function MaterialsPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const actor = await requirePageActor();
  const params = await searchParams;

  const page = Number.parseInt(params.page ?? '1', 10) || 1;
  const semester = params.semester ? Number.parseInt(params.semester, 10) : undefined;

  const [result, courses, filters] = await Promise.all([
    listMaterials(actor, {
      q: params.q,
      courseId: params.courseId,
      academicYear: params.academicYear,
      semester: Number.isFinite(semester) ? semester : undefined,
      fileType: params.fileType,
      page,
      pageSize: 12,
    }),
    listCourses(actor),
    listCatalogFilters(actor),
  ]);

  const buildHref = (target: number) => {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (value && key !== 'page') query.set(key, value);
    }
    query.set('page', String(target));
    return `/materials?${query.toString()}`;
  };

  return (
    <div className="space-y-8">
      <PageHeader
        title="Browse materials"
        description={
          <>
            {result.total} material{result.total === 1 ? '' : 's'} shared with the class. Only
            approved material is visible here.
          </>
        }
      />

      <Suspense fallback={<div className="cv-card h-20" />}>
        <MaterialFilters
          courses={courses.map((course) => ({
            id: course.id,
            courseName: course.courseName,
            courseCode: course.courseCode,
          }))}
          academicYears={filters.academicYears}
          semesters={filters.semesters}
          fileTypes={filters.fileTypes}
        />
      </Suspense>

      {result.items.length === 0 ? (
        <EmptyState
          icon={<SearchX size={28} />}
          title="Nothing matches your search"
          description="Try a different term, or clear the filters to see everything that has been shared."
          action={
            <a href="/materials" className="cv-btn cv-btn-secondary">
              Clear filters
            </a>
          }
        />
      ) : (
        <>
          <MaterialList
            materials={result.items}
            editHref={
              actor.role === 'admin'
                ? (material) => `/materials/${material.id}/edit`
                : undefined
            }
          />
          <Pagination page={result.page} pageCount={result.pageCount} buildHref={buildHref} />
        </>
      )}
    </div>
  );
}
