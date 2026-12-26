import type { Metadata } from 'next';
import Link from 'next/link';
import { CalendarDays, Download, Eye, Upload } from 'lucide-react';
import { requirePageActor } from '@/server/auth/guards';
import { getActivePublishedTimetableEntries, listTimetables } from '@/server/services/timetables';
import type { PublishedTimetableEntry } from '@/lib/types';
import { PublishedTimetableManager } from '@/components/published-timetable-manager';
import { timetablePreviewKind } from '@/server/timetables/file-policy';
import { Badge, EmptyState, Notice, PageHeader, StatusBadge } from '@/components/ui';
import { TimetableActions } from '@/components/timetable-actions';
import { TimetablePreview } from '@/components/timetable-preview';
import {
  formatBytes,
  formatDate,
  formatDateTime,
  semesterLabel,
  uploaderLabel,
} from '@/lib/format';

export const metadata: Metadata = { title: 'Published timetable' };

export default async function PublishedTimetablePage({
  searchParams,
}: {
  searchParams: Promise<{ published?: string; proposed?: string }>;
}) {
  const actor = await requirePageActor();
  const params = await searchParams;
  const [board, publishedEntries] = await Promise.all([
    listTimetables(actor),
    getActivePublishedTimetableEntries(actor, { extractIfMissing: false }).catch(
      () => [] as PublishedTimetableEntry[],
    ),
  ]);

  const canUpload = actor.role === 'admin' || actor.role === 'course_rep';

  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow="Classroom"
        title="Published class timetable"
        description="View the official class timetable document, published versions, and timetable history in one place."
        actions={
          canUpload ? (
            <Link href="/timetable/upload" className="cv-btn cv-btn-primary">
              <Upload size={16} />
              {actor.role === 'admin' ? 'Upload timetable' : 'Propose replacement'}
            </Link>
          ) : null
        }
      />

      {params.published ? (
        <Notice tone="success" title="Timetable published">
          The new document is now the active timetable for everyone. The previous version has moved
          to the history below.
        </Notice>
      ) : null}
      {params.proposed ? (
        <Notice tone="success" title="Proposal submitted">
          An administrator will review your timetable. It will not become official until it is
          approved.
        </Notice>
      ) : null}

      {board.active ? (
        <section className="cv-card overflow-clip">
          <header className="flex flex-col gap-2 border-b border-line px-4 py-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0">
              <p className="text-xs font-medium uppercase tracking-wide text-muted">
                Current timetable
              </p>
              <h2 className="mt-0.5 text-lg font-semibold text-navy">{board.active.title}</h2>
              <p className="mt-0.5 text-sm text-muted">
                {board.active.academicYear} · {semesterLabel(board.active.semester)}
                {board.active.publishedAt
                  ? ` · published ${formatDate(board.active.publishedAt)}`
                  : ''}
              </p>
            </div>
            <Badge tone="ok">Active</Badge>
          </header>

          {board.active.description ? (
            <p className="border-b border-line px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap text-muted">
              {board.active.description}
            </p>
          ) : null}

          <TimetablePreview
            src={`/api/timetables/${board.active.id}/file?disposition=inline`}
            kind={timetablePreviewKind(board.active.originalFilename)}
            title={board.active.title}
          />

          {timetablePreviewKind(board.active.originalFilename) === null ? (
            <div className="px-4 py-6 text-sm text-muted">
              This timetable is a spreadsheet. Download it to open in Excel.
            </div>
          ) : null}

          <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-4 py-3">
            <p className="text-xs text-faint">
              {board.active.originalFilename} · {formatBytes(board.active.fileSize)} · uploaded by{' '}
              {uploaderLabel(board.active.uploaderName, board.active.uploaderRole)}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <Link href={`/timetable/${board.active.id}`} className="cv-btn cv-btn-secondary px-2.5 py-1 text-xs">
                <Eye size={14} />
                Details
              </Link>
              <a
                href={`/api/timetables/${board.active.id}/file?disposition=attachment`}
                className="cv-btn cv-btn-primary px-2.5 py-1 text-xs"
              >
                <Download size={14} />
                Download
              </a>
            </div>
          </footer>
        </section>
      ) : (
        <EmptyState
          icon={<CalendarDays size={28} />}
          title="No timetable has been published yet"
          description="When an administrator publishes the class timetable it will appear here. Students can then view or download it at any time."
          action={
            actor.role === 'admin' ? (
              <Link href="/timetable/upload" className="cv-btn cv-btn-primary">
                <Upload size={16} />
                Upload timetable
              </Link>
            ) : actor.role === 'course_rep' ? (
              <Link href="/timetable/upload" className="cv-btn cv-btn-secondary">
                Propose a timetable
              </Link>
            ) : undefined
          }
        />
      )}

      {canUpload ? <PublishedTimetableManager initialEntries={publishedEntries} /> : null}

      {board.awaitingReview.length > 0 ? (
        <section className="space-y-3">
          <div>
            <h2 className="text-lg font-semibold text-navy">Awaiting your approval</h2>
            <p className="text-sm text-muted">
              These are proposals from course representatives. They are not visible to students
              until approved.
            </p>
          </div>
          <ul className="space-y-3">
            {board.awaitingReview.map((timetable) => (
              <li key={timetable.id} className="cv-card p-4">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <Link
                      href={`/timetable/${timetable.id}`}
                      className="text-[15px] font-medium text-navy hover:text-accent hover:underline"
                    >
                      {timetable.title}
                    </Link>
                    <p className="mt-0.5 text-sm text-muted">
                      {timetable.academicYear} · {semesterLabel(timetable.semester)} · proposed by{' '}
                      {uploaderLabel(timetable.uploaderName, timetable.uploaderRole)}
                    </p>
                    {timetable.description ? (
                      <p className="mt-2 max-w-2xl text-sm text-muted">{timetable.description}</p>
                    ) : null}
                    <p className="mt-2 text-xs text-faint">
                      {formatDateTime(timetable.createdAt)} · {formatBytes(timetable.fileSize)} ·{' '}
                      {timetable.originalFilename}
                    </p>
                  </div>
                  <div className="shrink-0">
                    <TimetableActions
                      timetableId={timetable.id}
                      canReview
                      canDelete={false}
                    />
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {board.myProposals.length > 0 ? (
        <section className="space-y-3">
          <div>
            <h2 className="text-lg font-semibold text-navy">Your proposals</h2>
            <p className="text-sm text-muted">
              Pending proposals are not official. If one is rejected, the reason appears here.
            </p>
          </div>
          <ul className="space-y-3">
            {board.myProposals.map((timetable) => (
              <li key={timetable.id} className="cv-card p-4">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <Link
                      href={`/timetable/${timetable.id}`}
                      className="text-[15px] font-medium text-navy hover:text-accent hover:underline"
                    >
                      {timetable.title}
                    </Link>
                    <p className="mt-0.5 text-sm text-muted">
                      {timetable.academicYear} · {semesterLabel(timetable.semester)} ·{' '}
                      {formatDateTime(timetable.createdAt)}
                    </p>
                    {timetable.status === 'rejected' && timetable.moderationFeedback ? (
                      <p className="mt-2 text-sm text-danger">
                        Rejected: {timetable.moderationFeedback}
                      </p>
                    ) : null}
                  </div>
                  <StatusBadge status={timetable.status} />
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {board.history.length > 0 ? (
        <section className="space-y-3">
          <div>
            <h2 className="text-lg font-semibold text-navy">Earlier timetables</h2>
            <p className="text-sm text-muted">
              Replacement history is kept so you can still check an earlier version.
            </p>
          </div>
          <ul className="divide-y divide-line rounded-2xl border border-line bg-surface">
            {board.history.map((timetable) => (
              <li
                key={timetable.id}
                className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <Link
                    href={`/timetable/${timetable.id}`}
                    className="text-sm font-medium text-navy hover:text-accent hover:underline"
                  >
                    {timetable.title}
                  </Link>
                  <p className="text-xs text-faint">
                    {timetable.academicYear} · {semesterLabel(timetable.semester)} · replaced
                    {timetable.updatedAt ? ` ${formatDate(timetable.updatedAt)}` : ''} ·{' '}
                    {formatBytes(timetable.fileSize)}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <StatusBadge status={timetable.status} />
                  <a
                    href={`/api/timetables/${timetable.id}/file?disposition=attachment`}
                    className="cv-btn cv-btn-secondary px-2 py-1 text-xs"
                  >
                    <Download size={13} />
                    Download
                  </a>
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}