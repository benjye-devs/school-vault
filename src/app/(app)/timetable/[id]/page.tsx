import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import Link from 'next/link';
import { Download, Eye, Upload } from 'lucide-react';
import { requirePageActor } from '@/server/auth/guards';
import { getTimetable } from '@/server/services/timetables';
import { timetablePreviewKind } from '@/server/timetables/file-policy';
import { DetailRow, Notice, PageHeader, StatusBadge } from '@/components/ui';
import { TimetableActions } from '@/components/timetable-actions';
import { TimetablePreview } from '@/components/timetable-preview';
import {
  formatBytes,
  formatDateTime,
  semesterLabel,
  uploaderLabel,
} from '@/lib/format';

export const metadata: Metadata = { title: 'Timetable' };

export default async function TimetableDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const actor = await requirePageActor();
  const { id } = await params;

  let timetable;
  try {
    timetable = await getTimetable(actor, id);
  } catch {
    notFound();
  }

  const kind = timetablePreviewKind(timetable.originalFilename);
  const canReview = actor.role === 'admin' && timetable.status === 'pending';
  const canDelete = actor.role === 'admin';
  const fileUrl = `/api/timetables/${timetable.id}/file?disposition=inline`;

  return (
    <div className="space-y-8">
      <PageHeader
        title={timetable.title}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <StatusBadge status={timetable.status} />
            <span>
              {timetable.academicYear} · {semesterLabel(timetable.semester)}
            </span>
          </span>
        }
        actions={
          <>
            {kind ? (
              <a
                href={fileUrl}
                target="_blank"
                rel="noreferrer"
                className="cv-btn cv-btn-secondary"
              >
                <Eye size={16} />
                Preview
              </a>
            ) : null}
            <a
              href={`/api/timetables/${timetable.id}/file?disposition=attachment`}
              className="cv-btn cv-btn-primary"
            >
              <Download size={16} />
              Download
            </a>
          </>
        }
      />

      {timetable.status === 'pending' ? (
        <Notice tone="warning" title="Awaiting administrator approval">
          This proposal is not official yet, so students cannot see it. An administrator can approve
          it from here.
        </Notice>
      ) : null}

      {timetable.status === 'superseded' ? (
        <Notice tone="info" title="Earlier version">
          This timetable has been replaced. It is kept for reference, but the current timetable is
          the one marked active on the Timetable page.
        </Notice>
      ) : null}

      {timetable.status === 'rejected' && timetable.moderationFeedback ? (
        <Notice tone="danger" title="This proposal was rejected">
          {timetable.moderationFeedback}
        </Notice>
      ) : null}

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="min-w-0 space-y-5">
          {timetable.description ? (
            <section className="cv-card p-5">
              <h2 className="text-sm font-semibold">Description</h2>
              <p className="mt-2 text-sm leading-relaxed whitespace-pre-wrap text-muted">
                {timetable.description}
              </p>
            </section>
          ) : null}

          {kind ? (
            <section className="cv-card overflow-clip">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-2.5">
                <h2 className="text-sm font-semibold">Timetable document</h2>
                <span className="text-xs text-faint">No download needed</span>
              </div>
              <TimetablePreview src={fileUrl} kind={kind} title={timetable.title} />
            </section>
          ) : (
            <section className="cv-card p-5">
              <h2 className="text-sm font-semibold">Spreadsheet</h2>
              <p className="mt-2 text-sm text-muted">
                This timetable is an Excel file. Download it to open in Excel or a compatible
                spreadsheet app.
              </p>
              <a
                href={`/api/timetables/${timetable.id}/file?disposition=attachment`}
                className="cv-btn cv-btn-primary mt-3 max-w-full break-all text-left"
              >
                <Download size={16} />
                Download {timetable.originalFilename}
              </a>
            </section>
          )}
        </div>

        <aside className="min-w-0 space-y-4">
          <section className="cv-card p-5">
            <h2 className="text-sm font-semibold">Details</h2>
            <dl className="mt-2">
              <DetailRow label="Academic year">{timetable.academicYear}</DetailRow>
              <DetailRow label="Semester">{semesterLabel(timetable.semester)}</DetailRow>
              <DetailRow label="File">
                <span className="break-all">{timetable.originalFilename}</span>
              </DetailRow>
              <DetailRow label="Size">{formatBytes(timetable.fileSize)}</DetailRow>
              <DetailRow label="Uploaded by">
                {uploaderLabel(timetable.uploaderName, timetable.uploaderRole)}
              </DetailRow>
              <DetailRow label="Uploaded">{formatDateTime(timetable.createdAt)}</DetailRow>
              {timetable.publishedAt ? (
                <DetailRow label="Published">{formatDateTime(timetable.publishedAt)}</DetailRow>
              ) : null}
            </dl>
          </section>

          {canReview ? (
            <section className="cv-card p-5">
              <h2 className="text-sm font-semibold">Review this proposal</h2>
              <p className="mt-1 text-xs text-faint">
                Approving replaces the active timetable. Rejecting keeps this version out of the
                official timetable.
              </p>
              <div className="mt-3">
                <TimetableActions timetableId={timetable.id} canReview canDelete={false} />
              </div>
            </section>
          ) : null}

          {actor.role === 'admin' && timetable.status === 'active' ? (
            <section className="cv-card p-5">
              <h2 className="text-sm font-semibold">Replace this timetable</h2>
              <p className="mt-1 text-xs text-faint">
                Upload a new document to publish it. This version will be kept in the history.
              </p>
              <Link href="/timetable/upload" className="cv-btn cv-btn-secondary mt-3">
                <Upload size={16} />
                Upload a replacement
              </Link>
            </section>
          ) : null}

          {canDelete ? (
            <section className="cv-card p-5">
              <h2 className="text-sm font-semibold">Manage</h2>
              <p className="mt-1 text-xs text-faint">
                Deleting removes the stored file permanently. To replace it and keep history, upload
                a new timetable instead.
              </p>
              <div className="mt-3">
                <TimetableActions timetableId={timetable.id} canReview={false} canDelete />
              </div>
            </section>
          ) : null}
        </aside>
      </div>
    </div>
  );
}
