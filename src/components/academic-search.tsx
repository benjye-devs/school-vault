'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  Bookmark,
  CalendarDays,
  FileText,
  FolderOpen,
  MessageCircleQuestion,
  Search as SearchIcon,
  X,
} from 'lucide-react';
import type { Course, Material } from '@/lib/types';
import { MaterialList } from '@/components/material-card';
import { EmptyState, Notice } from '@/components/ui';
import { formatDate } from '@/lib/format';

type SearchType = 'all' | 'materials' | 'bookmarks' | 'courses' | 'questions' | 'timetables';

interface SearchQuestionHit {
  id: string;
  materialId: string;
  materialTitle: string;
  courseName: string;
  courseCode: string | null;
  body: string;
  answerCount: number;
  isResolved: boolean;
  createdAt: string;
}

interface SearchTimetableHit {
  id: string;
  title: string;
  description: string | null;
  academicYear: string;
  semester: number;
  status: string;
  publishedAt: string | null;
}

interface GlobalSearchResults {
  query: string;
  materials: Material[];
  bookmarks: Material[];
  courses: Course[];
  questions: SearchQuestionHit[];
  timetables: SearchTimetableHit[];
  counts: {
    materials: number;
    bookmarks: number;
    courses: number;
    questions: number;
    timetables: number;
    total: number;
  };
}

const EMPTY_RESULTS: GlobalSearchResults = {
  query: '',
  materials: [],
  bookmarks: [],
  courses: [],
  questions: [],
  timetables: [],
  counts: {
    materials: 0,
    bookmarks: 0,
    courses: 0,
    questions: 0,
    timetables: 0,
    total: 0,
  },
};

function countFor(type: SearchType, counts: GlobalSearchResults['counts']): number {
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

/**
 * Client-owned search over the same authorised API the server page uses.
 *
 * The first result set is rendered by the server; later keystrokes are
 * debounced, fetched from /api/search with an AbortController and reflected in
 * place. The URL stays in sync through the native History API, so a result set
 * can still be linked or refreshed.
 */
export function AcademicSearch({
  initialResults,
  initialType,
  types,
  labels,
}: {
  initialResults: GlobalSearchResults;
  initialType: SearchType;
  types: SearchType[];
  labels: Record<SearchType, string>;
}) {
  const [query, setQuery] = useState(initialResults.query);
  const [type, setType] = useState<SearchType>(initialType);
  const [results, setResults] = useState(initialResults);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const skipInitialFetch = useRef(true);
  const requestKey = `${initialResults.query}|${initialType}`;

  useEffect(() => {
    const onPopState = () => {
      const params = new URLSearchParams(window.location.search);
      setQuery(params.get('q') ?? '');
      const nextType = params.get('type') as SearchType | null;
      setType(nextType && types.includes(nextType) ? nextType : 'all');
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [types]);

  useEffect(() => {
    skipInitialFetch.current = true;
    setQuery(initialResults.query);
    setType(initialType);
    setResults(initialResults);
    setError(null);
  }, [requestKey, initialResults, initialType]);

  useEffect(() => {
    const params = new URLSearchParams();
    if (query.trim()) params.set('q', query.trim());
    if (type !== 'all') params.set('type', type);
    const suffix = params.toString();
    window.history.replaceState(null, '', suffix ? `/search?${suffix}` : '/search');
  }, [query, type]);

  useEffect(() => {
    if (skipInitialFetch.current) {
      skipInitialFetch.current = false;
      return;
    }

    const needle = query.trim();
    if (!needle) {
      setResults(EMPTY_RESULTS);
      setLoading(false);
      setError(null);
      return;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setLoading(true);
      setError(null);
      try {
        const params = new URLSearchParams({ q: needle });
        if (type !== 'all') params.set('type', type);
        const response = await fetch(`/api/search?${params.toString()}`, {
          signal: controller.signal,
          cache: 'no-store',
        });
        if (!response.ok) throw new Error('Could not complete the search.');
        const data = (await response.json()) as GlobalSearchResults & { ok?: boolean };
        if (data.ok === false) throw new Error('Could not complete the search.');
        setResults(data);
      } catch (caught) {
        if (controller.signal.aborted) return;
        setError(caught instanceof Error ? caught.message : 'Could not complete the search.');
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, 300);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [query, type]);

  const hasVisibleResults = useMemo(
    () => results.materials.length > 0
      || results.bookmarks.length > 0
      || results.courses.length > 0
      || results.questions.length > 0
      || results.timetables.length > 0,
    [results],
  );

  const count = countFor(type, results.counts);

  return (
    <div className="space-y-6">
      <div className="cv-card flex flex-wrap items-center gap-3 p-3" aria-busy={loading}>
        <SearchIcon size={18} className="ml-1 text-faint" />
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search slides, notes, PDFs, topics, courses, questions…"
          aria-label="Search academic content"
          className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-faint"
          autoFocus
        />
        {query ? (
          <button
            type="button"
            onClick={() => setQuery('')}
            className="rounded-full p-1 text-faint transition hover:bg-surface hover:text-navy"
            aria-label="Clear search"
          >
            <X size={15} />
          </button>
        ) : null}
        <span className={`text-xs ${loading ? 'text-accent' : 'text-faint'}`} aria-live="polite">
          {loading ? 'Searching…' : query ? `${count} result${count === 1 ? '' : 's'}` : 'Live'}
        </span>
      </div>

      {error ? (
        <Notice tone="danger" title="Search failed">
          {error}
        </Notice>
      ) : null}

      {query.trim() ? (
        <nav aria-label="Search result types" className="flex flex-wrap gap-2">
          {types.map((option) => {
            const optionCount = countFor(option, results.counts);
            const active = type === option;
            return (
              <button
                key={option}
                type="button"
                onClick={() => setType(option)}
                aria-current={active ? 'page' : undefined}
                className={`cv-btn px-3 py-1.5 text-sm ${
                  active ? 'cv-btn-primary' : 'cv-btn-secondary'
                }`}
              >
                {labels[option]}
                <span className={active ? 'text-white/80' : 'text-faint'}>({optionCount})</span>
              </button>
            );
          })}
        </nav>
      ) : null}

      {loading ? (
        <div className="space-y-3" aria-hidden="true">
          <div className="h-4 w-40 animate-pulse rounded bg-surface-2" />
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {[0, 1, 2].map((item) => (
              <div key={item} className="cv-card h-32 animate-pulse p-4">
                <div className="h-3 w-2/3 rounded bg-surface-2" />
                <div className="mt-4 h-3 w-full rounded bg-surface-2" />
                <div className="mt-2 h-3 w-1/2 rounded bg-surface-2" />
              </div>
            ))}
          </div>
        </div>
      ) : !query.trim() ? (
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
              : `No ${labels[type].toLowerCase()} matched "${query}". Try searching everything instead.`
          }
          action={
            type === 'all' ? (
              <button type="button" onClick={() => setQuery('')} className="cv-btn cv-btn-secondary">
                New search
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setType('all')}
                className="cv-btn cv-btn-secondary"
              >
                Search everything
              </button>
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
                    className="cv-card cv-enter flex items-start gap-3 p-4 transition hover:border-accent/40 hover:shadow-sm"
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
                    className="cv-card cv-enter block p-4 transition hover:border-accent/40 hover:shadow-sm"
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
                    className="cv-card cv-enter block p-4 transition hover:border-accent/40 hover:shadow-sm"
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
