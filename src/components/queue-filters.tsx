'use client';

import { useEffect, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { RotateCcw, Search } from 'lucide-react';

export interface QueueFilterOption {
  value: string;
  label: string;
}

/**
 * Shared auto-applying filter bar for server-rendered management queues.
 *
 * Server components still own the query and its authorisation. This control
 * only changes the URL as soon as a filter is chosen, debounces text input and
 * shows a pending state while the new result set streams in.
 */
export function QueueFilters({
  basePath,
  status,
  statuses = [],
  statusParam = 'status',
  query,
  queryParam,
  queryLabel = 'Search',
  queryPlaceholder = 'Search',
  alwaysShowSearch = true,
}: {
  basePath: string;
  status?: string;
  statuses?: QueueFilterOption[];
  statusParam?: string;
  query?: string;
  queryParam?: string;
  queryLabel?: string;
  queryPlaceholder?: string;
  alwaysShowSearch?: boolean;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [text, setText] = useState(query ?? '');

  useEffect(() => {
    setText(query ?? '');
  }, [query]);

  function hrefFor(nextStatus: string | undefined, nextQuery: string): string {
    const params = new URLSearchParams();
    if (nextStatus) params.set(statusParam, nextStatus);
    if (queryParam && nextQuery.trim()) params.set(queryParam, nextQuery.trim());
    const suffix = params.toString();
    return suffix ? `${basePath}?${suffix}` : basePath;
  }

  function navigate(nextStatus: string | undefined, nextQuery: string) {
    startTransition(() => {
      router.push(hrefFor(nextStatus, nextQuery), { scroll: false });
    });
  }

  useEffect(() => {
    if (text === (query ?? '')) return;
    const timer = window.setTimeout(() => navigate(status, text), 300);
    return () => window.clearTimeout(timer);
    // navigate is re-created each render; its inputs are the meaningful deps.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, query, status, statusParam, queryParam, basePath]);

  const isFiltered = Boolean(status || text.trim());

  return (
    <div className="cv-card space-y-4 p-4 sm:p-5" aria-busy={isPending}>
      {statuses.length > 0 ? (
        <nav aria-label="Filter by status" className="flex flex-wrap items-center gap-2">
          {statuses.map((option) => {
            const active = (status ?? '') === option.value;
            return (
              <button
                key={option.value}
                type="button"
                onClick={() => navigate(option.value || undefined, text)}
                aria-current={active ? 'page' : undefined}
                className={`rounded-full px-4 py-2 text-sm font-medium transition ${
                  active
                    ? 'bg-navy text-white shadow-sm'
                    : 'border border-line bg-surface text-muted hover:border-line-strong hover:text-navy'
                }`}
              >
                {option.label}
              </button>
            );
          })}
        </nav>
      ) : null}

      {alwaysShowSearch && queryParam ? (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <div className="min-w-0 flex-1">
            <label className="cv-label text-xs" htmlFor={`${queryParam}-input`}>
              {queryLabel}
            </label>
            <div className="relative">
              <Search
                size={15}
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-faint"
              />
              <input
                id={`${queryParam}-input`}
                value={text}
                onChange={(event) => setText(event.target.value)}
                placeholder={queryPlaceholder}
                className="cv-input py-2.5 pl-9 text-sm"
              />
            </div>
          </div>
          <div className="flex items-center gap-2">
            {isFiltered ? (
              <button
                type="button"
                onClick={() => {
                  setText('');
                  navigate(undefined, '');
                }}
                className="cv-btn cv-btn-ghost"
              >
                <RotateCcw size={14} />
                Clear
              </button>
            ) : null}
            <span className={`text-xs ${isPending ? 'text-accent' : 'text-faint'}`} aria-live="polite">
              {isPending ? 'Updating…' : 'Filters apply automatically'}
            </span>
          </div>
        </div>
      ) : !alwaysShowSearch || !queryParam ? (
        <p className={`text-xs ${isPending ? 'text-accent' : 'text-faint'}`} aria-live="polite">
          {isPending ? 'Updating…' : 'Filters apply automatically'}
        </p>
      ) : null}
    </div>
  );
}
