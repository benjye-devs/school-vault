'use client';

import { useMemo, useState } from 'react';
import { Bookmark, Search } from 'lucide-react';
import type { Material } from '@/lib/types';
import { MaterialList } from '@/components/material-card';
import { EmptyState } from '@/components/ui';

/** Instant search over the signed-in user's bookmarks. */
export function BookmarkBrowser({ materials }: { materials: Material[] }) {
  const [query, setQuery] = useState('');

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return materials;
    return materials.filter((material) =>
      `${material.title} ${material.topic ?? ''} ${material.courseName} ${material.courseCode ?? ''}`
        .toLowerCase()
        .includes(needle));
  }, [materials, query]);

  if (materials.length === 0) {
    return (
      <EmptyState
        icon={<Bookmark size={28} />}
        title="Nothing bookmarked yet"
        description="Open a material and use the bookmark button to keep it here."
      />
    );
  }

  return (
    <div className="space-y-4">
      <div className="cv-card flex flex-wrap items-center gap-3 p-3">
        <div className="relative min-w-56 flex-1">
          <Search
            size={15}
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-faint"
          />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            type="search"
            placeholder="Search your bookmarks"
            aria-label="Search your bookmarks"
            className="cv-input py-1.5 pl-9 text-sm"
          />
        </div>
        <span className="text-xs text-faint" aria-live="polite">
          {visible.length} of {materials.length} saved
        </span>
      </div>

      {visible.length === 0 ? (
        <EmptyState
          icon={<Search size={28} />}
          title="No matching bookmarks"
          description={`Nothing saved matches “${query}”. Try a different term.`}
        />
      ) : (
        <MaterialList materials={visible} />
      )}
    </div>
  );
}
