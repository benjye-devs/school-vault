import type { Metadata } from 'next';
import Link from 'next/link';
import {
  Bookmark,
  CalendarDays,
  FileText,
  FolderOpen,
  MessageCircleQuestion,
  Search as SearchIcon,
} from 'lucide-react';
import { requirePageActor } from '@/server/auth/guards';
import {
  globalSearch,
  parseSearchType,
  SEARCH_TYPES,
  SEARCH_TYPE_LABELS,
  type SearchType,
} from '@/server/services/search';
import { EmptyState, PageHeader } from '@/components/ui';
import { MaterialList } from '@/components/material-card';
import { formatDate } from '@/lib/format';

export const metadata: Metadata = { title: 'Search' };

interface SearchParams {
  q?: string;
  type?: string;
}

function countFor(type: SearchType, counts: Awaited<ReturnType<typeof globalSearch>>['counts']): number {
  switch (type) {
    case 'materials':
      return counts.materials;
    case 'bookmarks':
      return counts.bookmarks;
    case 'courses':
      return counts.courses;
    case 'questions':
      return counts.questions;
    case 'timetables':
      return counts.timetables;
    default:
      return counts.total;
  }
}

export default async function SearchPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const actor = await requirePageActor();
  const params = await searchParams;
  const query = params.q?.trim() ?? '';
  const type = parseSearchType(params.type);

  const results = await globalSearch(actor, query, { limit: 30, type });

  const hrefFor = (next: SearchType) => {
    const nextParams = new URLSearchParams();
    if (query) nextParams.set('q', query);
    if (next !== 'all') nextParams.set('type', next);
    const suffix = nextParams.toString();
    return suffix ? `/search?${suffix}` : '/search';
  };

  const hasVisibleResults =
    results.materials.length > 0 ||
    results.bookmarks.length > 0 ||
    results.courses.length > 0 ||
    results.questions.length > 0 ||
    results.timetables.length > 0;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Academic search"
        description="One search across lecture slides, notes, PDFs, courses, Q&A, timetables and your bookmarks."
      />

      <form action="/search" method="get" className="cv-card flex flex-wrap items-center gap-3 p-3">
        <SearchIcon size={18} className="ml-1 text-faint" />
        <input
          name="q"
          defaultValue={query}
          placeholder="Search slides, notes, PDFs, topics, courses, questions…"
          className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-faint"
          autoFocus
        />
        {type !== 'all' ? <input type="hidden" name="type" value={type} /> : null}
        <button type="submit" className="cv-btn cv-btn-primary px-3 py-1.5 text-sm">
          Search
        </button>
      </form>

      {query ? (
        <nav aria-label="Search result types" className="flex flex-wrap gap-2">
          {SEARCH_TYPES.map((option) => {
            const count = countFor(option, results.counts);
            const active = type === option;
            return (
              <Link
                key={option}
                href={hrefFor(option)}
                aria-current={active ? 'page' : undefined}
                className={`cv-btn px-3 py-1.5 text-sm ${
                  active ? 'cv-btn-primary' : 'cv-btn-secondary'
                }`}
              >
                {SEARCH_TYPE_LABELS[option]}
                <span className={active ? 'text-white/80' : 'text-faint'}>({count})</span>
              </Link>
            );
          })}
        </nav>
      ) : null}

      {!query ? (
        <EmptyState
          icon={<SearchIcon size={28} />}
          title="Start searching"
          description="Search the whole library at once: slides, notes, PDFs, course descriptions, Q&A threads, timetables and your own bookmarks."
        />
      ) : !hasVisibleResults ? (
        <EmptyState
          icon={<SearchIcon size={28} />}
          title="No results found"
          description={
            type === 'all'
              ? 'Try a different search term, or check your spelling.'
              : `No ${SEARCH_TYPE_LABELS[type].toLowerCase()} matched "${query}". Try searching everything instead.`
          }
          action={
            type === 'all' ? (
              <Link href="/search" className="cv-btn cv-btn-secondary">
                New search
              </Link>
            ) : (
              <Link href={hrefFor('all')} className="cv-btn cv-btn-secondary">
                Search everything
              </Link>
            )
          }
        />
      ) : (
        <div className="space-y-8">
          {results.courses.length > 0 ? (
            <section className="space-y-3">
              <h2 className="text-sm font-semibold">Courses ({results.counts.courses})</h2>
              <div className="grid gap-3 sm:grid-cols-2">
                {results.courses.map((course) => (
                  <Link
                    key={course.id}
                    href={`/courses/${course.id}`}
                    className="cv-card flex items-start gap-3 p-4 transition hover:border-accent/40 hover:shadow-sm"
                  >
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-accent-soft text-accent">
                      <FolderOpen size={18} />
                    </span>
                    <div className="min-w-0">
                      <p className="font-medium text-navy">
                        {course.courseCode ? `${course.courseCode} — ` : ''}
                        {course.courseName}
                      </p>
                      <p className="text-sm text-muted">
                        {course.academicYear} • Semester {course.semester}
                        {course.lecturerName ? ` • ${course.lecturerName}` : ''}
                      </p>
                      {course.description ? (
                        <p className="mt-1 line-clamp-2 text-xs text-faint">{course.description}</p>
                      ) : null}
                    </div>
                  </Link>
                ))}
              </div>
            </section>
          ) : null}

          {results.bookmarks.length > 0 ? (
            <section className="space-y-3">
              <h2 className="flex items-center gap-2 text-sm font-semibold">
                <Bookmark size={16} className="text-muted" />
                Your bookmarks ({results.counts.bookmarks})
              </h2>
              <MaterialList materials={results.bookmarks} />
            </section>
          ) : null}

          {results.materials.length > 0 ? (
            <section className="space-y-3">
              <h2 className="flex items-center gap-2 text-sm font-semibold">
                <FileText size={16} className="text-muted" />
                Materials ({results.counts.materials})
              </h2>
              <MaterialList materials={results.materials} />
            </section>
          ) : null}

          {results.questions.length > 0 ? (
            <section className="space-y-3">
              <h2 className="flex items-center gap-2 text-sm font-semibold">
                <MessageCircleQuestion size={16} className="text-muted" />
                Questions &amp; answers ({results.counts.questions})
              </h2>
              <div className="space-y-3">
                {results.questions.map((question) => (
                  <Link
                    key={question.id}
                    href={`/materials/${question.materialId}#questions`}
                    className="cv-card block p-4 transition hover:border-accent/40 hover:shadow-sm"
                  >
                    <div className="flex flex-wrap items-center gap-2 text-xs text-faint">
                      <span className="font-medium text-accent">
                        {question.courseCode ? `${question.courseCode} • ` : ''}
                        {question.courseName}
                      </span>
                      <span>•</span>
                      <span>{question.materialTitle}</span>
                      <span>•</span>
                      <span>{formatDate(question.createdAt)}</span>
                    </div>
                    <p className="mt-2 line-clamp-3 break-words text-sm text-navy">{question.body}</p>
                    <p className="mt-2 text-xs text-muted">
                      {question.answerCount} answer{question.answerCount === 1 ? '' : 's'}
                      {question.isResolved ? ' • Resolved' : ' • Open'}
                    </p>
                  </Link>
                ))}
              </div>
            </section>
          ) : null}

          {results.timetables.length > 0 ? (
            <section className="space-y-3">
              <h2 className="flex items-center gap-2 text-sm font-semibold">
                <CalendarDays size={16} className="text-muted" />
                Timetables ({results.counts.timetables})
              </h2>
              <div className="grid gap-3 sm:grid-cols-2">
                {results.timetables.map((timetable) => (
                  <Link
                    key={timetable.id}
                    href={`/timetable/${timetable.id}`}
                    className="cv-card block p-4 transition hover:border-accent/40 hover:shadow-sm"
                  >
                    <p className="font-medium text-navy">{timetable.title}</p>
                    <p className="text-sm text-muted">
                      {timetable.academicYear} • Semester {timetable.semester}
                    </p>
                    {timetable.description ? (
                      <p className="mt-1 line-clamp-2 text-xs text-faint">{timetable.description}</p>
                    ) : null}
                    <p className="mt-2 text-xs text-faint">
                      {timetable.status === 'active' ? 'Current timetable' : 'Previous version'}
                      {timetable.publishedAt ? ` • published ${formatDate(timetable.publishedAt)}` : ''}
                    </p>
                  </Link>
                ))}
              </div>
            </section>
          ) : null}
        </div>
      )}
    </div>
  );
}
