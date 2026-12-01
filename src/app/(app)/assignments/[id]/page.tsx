import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import {
  ArrowLeft,
  CalendarClock,
  Download,
  Eye,
  FileText,
  Paperclip,
  Upload,
} from 'lucide-react';
import { canUploadIntoCourse, requirePageActor } from '@/server/auth/guards';
import { getAssignment } from '@/server/services/assignments';
import { Badge, DetailRow, Notice, PageHeader, StatusBadge } from '@/components/ui';
import { formatBytes, formatDate, formatDateTime, roleLabel, semesterLabel } from '@/lib/format';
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
    <div className="space-y-6 sm:space-y-8">
      <Link
        href="/assignments"
        className="inline-flex min-h-10 items-center gap-1.5 text-sm text-muted transition hover:text-accent"
      >
        <ArrowLeft size={15} />
        All assignments
      </Link>

      <PageHeader
        title={assignment.title}
        description={
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            {canManage ? <StatusBadge status={assignment.status} /> : null}
            <Link href={`/courses/${assignment.courseId}`} className="text-accent hover:underline">
              {assignment.courseName}
              {assignment.courseCode ? ` (${assignment.courseCode})` : ''}
            </Link>
            <span aria-hidden>·</span>
            <span>
              {semesterLabel(assignment.semester)} · {assignment.academicYear}
            </span>
          </span>
        }
        actions={
          canManage ? (
            <Link href={`/assignments/${assignment.id}/edit`} className="cv-btn cv-btn-secondary">
              Edit assignment
            </Link>
          ) : undefined
        }
      />

      {!published && canManage ? (
        <Notice tone="warning" title={assignment.status === 'archived' ? 'Archived' : 'Draft'}>
          {assignment.status === 'archived'
            ? 'This assignment is archived and hidden from students. Restore it to drafts to make it editable again.'
            : 'This assignment is a draft. Students cannot see it until you publish it.'}
        </Notice>
      ) : null}

      <section
        className={`cv-card flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between ${
          assignment.isOverdue ? 'border-l-4 border-l-warn' : 'border-l-4 border-l-accent'
        }`}
        aria-label="Assignment deadline"
      >
        <div className="flex items-start gap-3">
          <span
            className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${
              assignment.isOverdue ? 'bg-warn-soft text-warn' : 'bg-accent-soft text-accent'
            }`}
          >
            <CalendarClock size={21} aria-hidden />
          </span>
          <div className="min-w-0">
            <p className="text-xs font-medium uppercase tracking-wide text-muted">Deadline</p>
            <p className="mt-0.5 text-xl font-semibold tracking-tight text-navy sm:text-2xl">
              {formatDate(assignment.dueOn)}
            </p>
            <p className="mt-1 text-xs text-muted">
              Set on {formatDate(assignment.assignedOn)} · {semesterLabel(assignment.semester)}{' '}
              {assignment.academicYear}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 sm:justify-end">
          <Badge tone={assignment.isOverdue ? 'warn' : 'accent'}>
            {assignment.isOverdue ? 'Past due' : 'Upcoming'}
          </Badge>
          {!canManage && published ? <Badge tone="ok">Published</Badge> : null}
        </div>
      </section>

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="min-w-0 space-y-5">
          <section className="cv-card p-5 sm:p-6" aria-labelledby="instructions-heading">
            <div className="mb-3 flex items-center gap-2">
              <FileText size={17} className="text-accent" aria-hidden />
              <h2 id="instructions-heading" className="text-sm font-semibold text-navy">
                Instructions
              </h2>
            </div>
            <p className="text-sm leading-7 whitespace-pre-wrap break-words text-ink">
              {assignment.instructions}
            </p>
            {!canManage ? (
              <div className="mt-5 border-t border-line pt-4">
                <p className="text-xs leading-6 text-muted">
                  This is a notice only. There is no submission form; use the reference files below
                  for the material you need.
                </p>
              </div>
            ) : null}
          </section>

          <section className="cv-card p-5 sm:p-6" aria-labelledby="attachments-heading">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Paperclip size={17} className="text-accent" aria-hidden />
                <h2 id="attachments-heading" className="text-sm font-semibold text-navy">
                  Attachments
                </h2>
              </div>
              <span className="text-xs text-faint">
                {assignment.attachmentCount} {assignment.attachmentCount === 1 ? 'file' : 'files'}
              </span>
            </div>

            {assignment.attachments.length > 0 ? (
              <ul className="mt-4 space-y-2">
                {assignment.attachments.map((attachment) => (
                  <li
                    key={attachment.id}
                    className="rounded-xl border border-line bg-surface-2/20 p-3"
                  >
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                      <div className="flex min-w-0 items-start gap-3">
                        <FileText size={16} className="mt-0.5 shrink-0 text-muted" aria-hidden />
                        <div className="min-w-0">
                          <p className="break-words text-sm font-medium text-navy">
                            {attachment.originalFilename}
                          </p>
                          <p className="mt-0.5 text-xs text-faint">
                            {formatBytes(attachment.fileSize)} · {formatDateTime(attachment.createdAt)}
                            {attachment.uploaderName ? ` · ${attachment.uploaderName}` : ''}
                          </p>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 sm:shrink-0">
                        <a
                          href={`/api/assignments/${assignment.id}/attachments/${attachment.id}/file?disposition=inline`}
                          className="cv-btn cv-btn-ghost px-2.5 py-1 text-xs"
                          target="_blank"
                          rel="noreferrer"
                        >
                          <Eye size={14} />
                          Preview
                        </a>
                        <a
                          href={`/api/assignments/${assignment.id}/attachments/${attachment.id}/file?disposition=attachment`}
                          className="cv-btn cv-btn-secondary px-2.5 py-1 text-xs"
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
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-4 rounded-xl border border-dashed border-line bg-surface-2/20 px-4 py-8 text-center text-sm text-muted">
                No reference files have been attached to this assignment.
              </p>
            )}

            {canManage ? (
              <div className="mt-5 border-t border-line pt-5">
                <AttachmentUploader assignmentId={assignment.id} />
              </div>
            ) : null}
          </section>
        </div>

        <aside className="min-w-0 space-y-4">
          <section className="cv-card p-5" aria-labelledby="assignment-details-heading">
            <h2 id="assignment-details-heading" className="text-sm font-semibold text-navy">
              Details
            </h2>
            <dl className="mt-2">
              <DetailRow label="Course">
                <Link href={`/courses/${assignment.courseId}`} className="break-words text-accent hover:underline">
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
              <DetailRow label="Set by">{roleLabel(assignment.creatorRole)}</DetailRow>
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
            <section className="cv-card p-5" aria-labelledby="assignment-manage-heading">
              <h2 id="assignment-manage-heading" className="text-sm font-semibold text-navy">
                Manage
              </h2>
              <p className="mt-1 text-xs leading-6 text-muted">
                Publishing makes this notice visible to students. Archiving hides it without
                deleting its history.
              </p>
              <div className="mt-4">
                <AssignmentActions
                  assignmentId={assignment.id}
                  status={assignment.status}
                  canDelete={actor.role === 'admin'}
                />
              </div>
            </section>
          ) : published ? (
            <Notice tone="info" title="Reading only">
              Your course representative set this notice. There is no submission step for
              assignments in ClassVault.
            </Notice>
          ) : null}
        </aside>
      </div>

      {canManage ? (
        <p className="flex items-center gap-2 text-xs text-faint">
          <Upload size={14} aria-hidden />
          Reference files are visible to every student who can see this assignment.
        </p>
      ) : null}
    </div>
  );
}
