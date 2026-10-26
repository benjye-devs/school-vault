import type { Metadata } from 'next';
import Link from 'next/link';
import { Upload } from 'lucide-react';
import { requirePageUploader } from '@/server/auth/guards';
import { listOwnSubmissions } from '@/server/services/materials';
import { EmptyState, Notice, PageHeader, StatusBadge } from '@/components/ui';
import { formatBytes, formatDate, semesterLabel } from '@/lib/format';

export const metadata: Metadata = { title: 'My submissions' };

export default async function SubmissionsPage() {
  const actor = await requirePageUploader();
  const materials = await listOwnSubmissions(actor);

  const pending = materials.filter((material) => material.status === 'pending').length;
  const rejected = materials.filter((material) => material.status === 'rejected').length;

  return (
    <div className="space-y-6">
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
        <EmptyState
          title="You have not uploaded anything yet"
          description="Material you upload is reviewed by an administrator before students can see it."
          action={
            <Link href="/upload" className="cv-btn cv-btn-primary">
              Upload your first material
            </Link>
          }
        />
      ) : (
        <div className="cv-card overflow-x-auto">
          <table className="cv-table">
            <thead>
              <tr>
                <th>Title</th>
                <th>Course</th>
                <th>Term</th>
                <th>Size</th>
                <th>Uploaded</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {materials.map((material) => (
                <tr key={material.id}>
                  <td data-label="Title">
                    <Link
                      href={`/materials/${material.id}`}
                      className="font-medium text-navy hover:text-accent hover:underline"
                    >
                      {material.title}
                    </Link>
                    {material.topic ? (
                      <p className="mt-0.5 text-xs text-muted">{material.topic}</p>
                    ) : null}
                    {material.status === 'rejected' && material.moderationFeedback ? (
                      <p className="mt-1 max-w-md text-xs text-danger">
                        {material.moderationFeedback}
                      </p>
                    ) : null}
                  </td>
                  <td data-label="Course" className="text-muted">
                    {material.courseName}
                    {material.courseCode ? ` (${material.courseCode})` : ''}
                  </td>
                  <td data-label="Term" className="whitespace-nowrap text-muted">
                    {semesterLabel(material.semester)}
                    <br />
                    <span className="text-xs">{material.academicYear}</span>
                  </td>
                  <td data-label="Size" className="whitespace-nowrap text-muted">
                    {formatBytes(material.fileSize)}
                  </td>
                  <td data-label="Uploaded" className="whitespace-nowrap text-muted">
                    {formatDate(material.createdAt)}
                  </td>
                  <td data-label="Status" className="whitespace-nowrap">
                    <StatusBadge status={material.status} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Notice tone="info">
        Editing your own submission sends it back for review. Material you upload is only visible to
        students once an administrator has approved it.
      </Notice>
    </div>
  );
}
