import type { Metadata } from 'next';
import { Bookmark } from 'lucide-react';
import { requirePageActor } from '@/server/auth/guards';
import { listBookmarks } from '@/server/services/materials';
import { EmptyState, PageHeader } from '@/components/ui';
import { MaterialList } from '@/components/material-card';

export const metadata: Metadata = { title: 'Bookmarks' };

export default async function BookmarksPage() {
  const actor = await requirePageActor();
  const materials = await listBookmarks(actor);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Bookmarks"
        description="Material you saved for later. Only you can see this list."
      />

      {materials.length === 0 ? (
        <EmptyState
          icon={<Bookmark size={28} />}
          title="Nothing bookmarked yet"
          description="Open a material and use the bookmark button to keep it here."
        />
      ) : (
        <MaterialList materials={materials} />
      )}
    </div>
  );
}
