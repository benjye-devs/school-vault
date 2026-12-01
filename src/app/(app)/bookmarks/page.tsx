import type { Metadata } from 'next';
import { requirePageActor } from '@/server/auth/guards';
import { listBookmarks } from '@/server/services/materials';
import { PageHeader } from '@/components/ui';
import { BookmarkBrowser } from '@/components/bookmark-browser';

export const metadata: Metadata = { title: 'Saved' };

export default async function BookmarksPage() {
  const actor = await requirePageActor();
  const materials = await listBookmarks(actor);

  return (
    <div className="space-y-8">
      <PageHeader
        title="Saved"
        description="Material you saved for later. Only you can see this list."
      />

      <BookmarkBrowser materials={materials} />
    </div>
  );
}
