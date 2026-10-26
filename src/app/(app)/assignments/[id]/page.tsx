import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft, CalendarClock, Download, Eye, Paperclip } from 'lucide-react';
import { canUploadIntoCourse, requirePageActor } from '@/server/auth/guards';
import { getAssignment } from '@/server/services/assignments';
import { Badge, DetailRow, Notice, PageHeader, StatusBadge } from '@/components/ui';
import { formatBytes, formatDate, formatDateTime, semesterLabel } from '@/lib/format';
import { AssignmentActions } from '@/components/assignments/assignment-actions';
import {
  AttachmentDeleteButton,
  AttachmentUploader,
} from '@/components/assignments/attachment-manager';

export const metadata: Metadata = { title: 'Assignment' };

export default async function AssignmentPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const actor = await requirePageActor();
  const { id } = await params;

  let assignment;
  try {
    assignment = await getAssignment(actor, id);
  } catch {
    notFound();
  }

  const canManage = await canUploadIntoCourse(actor, assignment.courseId);
  const published = assignment.status === 'published';

  return (
    <div className="space-y-6">
      <div>
        <Link
          href="/assignments"
          className="inline-flex items-center gap-1 text-sm text-muted hover:text-accent"
        >
          <ArrowLeft size={15} />
          All assignments
        </Link>
      </div>

      <PageHeader
        title={assignment.title}
        description={
          <span className="flex flex-wrap items-center gap-2">
            {canManage ? <StatusBadge status={assignment.status} /> : null}
            <span>
              {assignment.courseName}
              {assignment.courseCode ? ` (${assignment.courseCode})` : ''} ·{' '}
              {semesterLabel(assignment.semester)} · {assignment.academicYear}
            </span>
          </span>
        }
        actions={
          canManage ? (
            <>
              <Link href={`/assignments/${assignment.id}/edit`} className="cv-btn cv-btn-secondary">
                Edit
              </Link>
            </>
          ) : null
        }
      />

      {!published && canManage ? (
        <Notice tone="warning" title={assignment.status === 'archived' ? 'Archived' : 'Draft'}>
          {assignment.status === 'archived'
            ? 'This assignment is archived and hidden from students.'
            : 'This assignment is a draft. Students cannot see it until you publish it.'}
        </Notice>
      ) : null}

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="space-y-5">
          <section className="cv-card p-5">
            <h2 className="text-sm font-semibold">Instructions</h2>
            <p className="mt-2 text-sm leading-relaxed whitespace-pre-wrap text-muted">
              {assignment.instructions}
            </p>
          </section>

          <section className="cv-card p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 text-sm font-semibold">
                <Paperclip size={16} className="text-muted" />
                Attachments
              </h2>
              <span className="text-xs text-faint">
                {assignment.attachmentCount} file{assignment.attachmentCount === 1 ? '' : 's'}
              </span>
            </div>

            {assignment.attachments.length === 0 ? (
              <p className="mt-3 text-sm text-muted">No files were attached to this assignment.</p>
            ) : (
              <ul className="mt-3 space-y-2">
                {assignment.attachments.map((attachment) => (
                  <li
                    key={attachment.id}
                    className="flex flex-wrap items-center justify-between gap-2 border-b border-line py-2 last:border-b-0"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-navy">
                        {attachment.originalFilename}
                      </p>
                      <p className="text-xs text-faint">
                        {formatBytes(attachment.fileSize)} · {formatDateTime(attachment.createdAt)}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <a
                        href={`/api/assignments/${assignment.id}/attachments/${attachment.id}/file?disposition=inline`}
                        className="cv-btn cv-btn-ghost px-2 py-1 text-xs"
                        target="_blank"
                        rel="noreferrer"
                      >
                        <Eye size={14} />
                        Preview
                      </a>
                      <a
                        href={`/api/assignments/${assignment.id}/attachments/${attachment.id}/file?disposition=attachment`}
                        className="cv-btn cv-btn-secondary px-2 py-1 text-xs"
                      >
                        <Download size={14} />
                        Download
                      </a>
                      {canManage ? (
                        <AttachmentDeleteButton
                          assignmentId={assignment.id}
                          attachmentId={attachment.id}
                        />
                      ) : null}
                    </div>
                  </li>
                ))}
              </ul>
            )}

            {canManage ? (
              <div className="mt-4 border-t border-line pt-4">
                <AttachmentUploader assignmentId={assignment.id} />
              </div>
            ) : (
              <p className="mt-3 text-xs text-faint">
                These files are for reading only. There is nothing to submit.
              </p>
            )}
          </section>
        </div>

        <aside className="space-y-4">
          <section className="cv-card p-5">
            <h2 className="text-sm font-semibold">Details</h2>
            <dl className="mt-2">
              <DetailRow label="Course">
                <Link href={`/courses/${assignment.courseId}`} className="text-accent hover:underline">
                  {assignment.courseName}
                </Link>
              </DetailRow>
              <DetailRow label="Assigned">{formatDate(assignment.assignedOn)}</DetailRow>
              <DetailRow label="Deadline">
                <span className="flex flex-wrap items-center gap-1.5">
                  <CalendarClock size={14} className="text-muted" />
                  {formatDate(assignment.dueOn)}
                  <Badge tone={assignment.isOverdue ? 'warn' : 'accent'}>
                    {assignment.isOverdue ? 'Past due' : 'Upcoming'}
                  </Badge>
                </span>
              </DetailRow>
              <DetailRow label="Semester">{semesterLabel(assignment.semester)}</DetailRow>
              <DetailRow label="Academic year">{assignment.academicYear}</DetailRow>
              <DetailRow label="Set by">{assignment.creatorName ?? 'Administrator'}</DetailRow>
              {assignment.publishedAt ? (
                <DetailRow label="Published">{formatDateTime(assignment.publishedAt)}</DetailRow>
              ) : null}
              {canManage ? (
                <DetailRow label="Status">
                  <StatusBadge status={assignment.status} />
                </DetailRow>
              ) : null}
            </dl>
          </section>

          {canManage ? (
            <section className="cv-card p-5">
              <h2 className="text-sm font-semibold">Manage</h2>
              <p className="mt-1 text-xs text-faint">
                Publishing makes the notice visible to students. Archiving hides it without deleting
                it.
              </p>
              <div className="mt-3">
                <AssignmentActions
                  assignmentId={assignment.id}
                  status={assignment.status}
                  canDelete={actor.role === 'admin'}
                />
              </div>
            </section>
          ) : null}
        </aside>
      </div>
    </div>
  );
}
