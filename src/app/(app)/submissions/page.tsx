import type { Metadata } from 'next';
import Link from 'next/link';
import { Upload } from 'lucide-react';
import { requirePageUploader } from '@/server/auth/guards';
import { listOwnSubmissions } from '@/server/services/materials';
import { Notice, PageHeader } from '@/components/ui';
import { SubmissionBrowser } from '@/components/submission-browser';

export const metadata: Metadata = { title: 'My submissions' };

export default async function SubmissionsPage() {
  const actor = await requirePageUploader();
  const materials = await listOwnSubmissions(actor);

  const pending = materials.filter((material) => material.status === 'pending').length;
  const rejected = materials.filter((material) => material.status === 'rejected').length;

  return (
    <div className="space-y-8">
      <PageHeader
        title="My submissions"
        description={`${materials.length} submission${materials.length === 1 ? '' : 's'} · ${pending} awaiting review · ${rejected} rejected.`}
        actions={
          <Link href="/upload" className="cv-btn cv-btn-primary">
            <Upload size={16} />
            Upload material
          </Link>
        }
      />

      {materials.length === 0 ? (
        <Notice tone="info">
          You have not uploaded anything yet. Material you upload is reviewed by an administrator
          before students can see it.
        </Notice>
      ) : (
        <SubmissionBrowser materials={materials} />
      )}

      <Notice tone="info">
        Editing your own submission sends it back for review. Material you upload is only visible to
        students once an administrator has approved it.
      </Notice>
    </div>
  );
}
