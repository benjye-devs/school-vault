import type { Metadata } from 'next';
import { requirePageActor } from '@/server/auth/guards';
import {
  globalSearch,
  parseSearchType,
  SEARCH_TYPES,
  SEARCH_TYPE_LABELS,
} from '@/server/services/search';
import { PageHeader } from '@/components/ui';
import { AcademicSearch } from '@/components/academic-search';

export const metadata: Metadata = { title: 'Search' };

export default async function SearchPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; type?: string }>;
}) {
  const actor = await requirePageActor();
  const params = await searchParams;
  const query = params.q?.trim() ?? '';
  const type = parseSearchType(params.type);
  const results = await globalSearch(actor, query, { limit: 30, type });

  return (
    <div className="space-y-6">
      <PageHeader
        title="Academic search"
        description="One search across lecture slides, notes, PDFs, courses, Q&A, timetables and your bookmarks."
      />

      <AcademicSearch
        initialResults={results}
        initialType={type}
        types={SEARCH_TYPES}
        labels={SEARCH_TYPE_LABELS}
      />
    </div>
  );
}
