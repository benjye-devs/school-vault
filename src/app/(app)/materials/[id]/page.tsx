import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import Link from 'next/link';
import { BookOpen, Download, Eye, Pencil } from 'lucide-react';
import { BookmarkToggle } from '@/components/bookmark-toggle';
import { canUploadIntoCourse, requirePageActor } from '@/server/auth/guards';
import { getMaterial, listCourseTopics } from '@/server/services/materials';
import { listMaterialQuestions } from '@/server/services/material-questions';
import { previewKind } from '@/server/materials/file-policy';
import {
  Badge,
  DetailRow,
  Notice,
  PageHeader,
  StatusBadge,
} from '@/components/ui';
import {
  formatBytes,
  formatDateTime,
  roleLabel,
  semesterLabel,
  uploaderLabel,
} from '@/lib/format';
import { ModerationActions } from '@/components/admin/moderation-actions';
import { TopicEditor } from '@/components/topic-editor';
import { MaterialReader } from '@/components/material-reader';
import { MaterialQuestions } from '@/components/material-questions';
import { MaterialStudyAssistant } from '@/components/material-study-assistant';
import { env } from '@/lib/env';

export const metadata: Metadata = { title: 'Material' };

export default async function MaterialPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const actor = await requirePageActor();
  const { id } = await params;

  let material;
  try {
    material = await getMaterial(actor, id);
  } catch {
    notFound();
  }

  const kind = previewKind(material.originalFilename);
  const isOwner = material.uploadedBy === actor.id;
  // The server allows an administrator to edit anything, and a course
  // representative to edit their own upload. Students edit nothing.
  const canManage = actor.role === 'admin' || (actor.role === 'course_rep' && isOwner);
  // Students only ever read approved material; the uploader and administrators
  // may also read a submission that is still awaiting review.
  const canStudy = material.status === 'approved' || isOwner || actor.role === 'admin';
  const canRead = kind !== null && canStudy;
  const courseTopics = canManage
    ? (await listCourseTopics(actor, material.courseId))
        .map((folder) => folder.topic)
        .filter((topic): topic is string => topic !== null)
    : [];

  // Questions exist only on approved material. A representative can answer
  // when they are currently assigned to the material's course; administrators
  // can answer anywhere.
  const questions =
    material.status === 'approved' ? await listMaterialQuestions(actor, material.id) : [];
  const canAnswer =
    material.status === 'approved'
      ? await canUploadIntoCourse(actor, material.courseId)
      : false;

  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow="Material"
        title={material.title}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <StatusBadge status={material.status} />
            <span>
              {material.courseName}
              {material.courseCode ? ` (${material.courseCode})` : ''} ·{' '}
              {semesterLabel(material.semester)} · {material.academicYear}
            </span>
          </span>
        }
        actions={
          <>
            {canRead && (kind === 'pdf' || kind === 'image' || kind === 'video') ? (
              <a
                href={`/api/materials/${material.id}/file?disposition=inline`}
                className="cv-btn cv-btn-secondary"
                target="_blank"
                rel="noreferrer"
              >
                <Eye size={16} />
                Preview
              </a>
            ) : null}
            <BookmarkToggle
              materialId={material.id}
              initialBookmarked={material.bookmarked ?? false}
            />
            <a
              href={`/api/materials/${material.id}/file?disposition=attachment`}
              className="cv-btn cv-btn-primary"
            >
              <Download size={16} />
              Download
            </a>
          </>
        }
      />

      {material.status === 'rejected' && material.moderationFeedback ? (
        <Notice tone="danger" title="This submission was rejected">
          {material.moderationFeedback}
        </Notice>
      ) : null}

      {material.status === 'pending' ? (
        <Notice tone="warning" title="Awaiting review">
          This material has not been approved yet, so it is not visible to students. You can still
          download your own copy.
        </Notice>
      ) : null}

      {actor.role === 'student' && material.status !== 'approved' ? (
        <Notice tone="info">
          Only approved material is shown to students. If something is missing, you can ask for it
          from the requests page.
        </Notice>
      ) : null}

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="min-w-0 space-y-5">
          {material.description ? (
            <section className="cv-card p-5">
              <h2 className="text-sm font-semibold">Description</h2>
              <p className="mt-2 text-sm leading-relaxed whitespace-pre-wrap text-muted">
                {material.description}
              </p>
            </section>
          ) : null}

          {canRead && kind ? (
            <section className="cv-card overflow-clip">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-2.5">
                <h2 className="flex items-center gap-2 text-sm font-semibold">
                  <BookOpen size={16} className="text-muted" />
                  {kind === 'video' ? 'Watch online' : 'Read online'}
                </h2>
                <span className="text-xs text-faint">No download needed</span>
              </div>
              <MaterialReader materialId={material.id} kind={kind} title={material.title} />
            </section>
          ) : null}

          {canStudy ? (
            <MaterialStudyAssistant
              materialId={material.id}
              materialTitle={material.title}
              aiEnabled={env.hasGemini}
            />
          ) : null}

          {material.status === 'approved' ? (
            <MaterialQuestions
              materialId={material.id}
              questions={questions}
              currentUserId={actor.id}
              canAnswer={canAnswer}
              isAdmin={actor.role === 'admin'}
            />
          ) : null}
        </div>

        <aside className="min-w-0 space-y-4">
          <section className="cv-card p-5">
            <h2 className="text-sm font-semibold">Details</h2>
            <dl className="mt-2">
              <DetailRow label="Course">
                <Link href={`/courses/${material.courseId}`} className="text-accent hover:underline">
                  {material.courseName}
                </Link>
              </DetailRow>
              <DetailRow label="Topic">
                {material.topic ? (
                  material.topic
                ) : (
                  <span className="text-faint">Unfiled — not in a topic folder</span>
                )}
              </DetailRow>
              {material.lecturerName ? (
                <DetailRow label="Lecturer">{material.lecturerName}</DetailRow>
              ) : null}
              <DetailRow label="Semester">{semesterLabel(material.semester)}</DetailRow>
              <DetailRow label="Academic year">{material.academicYear}</DetailRow>
              <DetailRow label="File">
                <span className="break-all">{material.originalFilename}</span>
              </DetailRow>
              <DetailRow label="Size">{formatBytes(material.fileSize)}</DetailRow>
              <DetailRow label="Uploaded by">
                {uploaderLabel(material.uploaderName, material.uploaderRole)}
                {material.uploaderRole && material.uploaderRole !== 'admin' ? (
                  <span className="text-muted"> ({roleLabel(material.uploaderRole)})</span>
                ) : null}
              </DetailRow>
              <DetailRow label="Uploaded">{formatDateTime(material.createdAt)}</DetailRow>
              {material.approvedAt ? (
                <DetailRow label="Approved">{formatDateTime(material.approvedAt)}</DetailRow>
              ) : null}
              {isOwner ? (
                <DetailRow label="Your copy">
                  <Badge tone="accent">You uploaded this</Badge>
                </DetailRow>
              ) : null}
            </dl>
          </section>

          {canManage ? (
            <section className="cv-card p-5">
              <h2 className="text-sm font-semibold">Manage</h2>
              <p className="mt-1 text-xs text-faint">
                Deleting removes the stored file for everyone. This cannot be undone.
              </p>
              <div className="mt-3 flex flex-col gap-3">
                <Link
                  href={`/materials/${material.id}/edit`}
                  className="cv-btn cv-btn-secondary px-2.5 py-1 text-xs"
                >
                  <Pencil size={14} />
                  Edit details and folder
                </Link>
                <TopicEditor
                  materialId={material.id}
                  currentTopic={material.topic}
                  courseTopics={courseTopics}
                />
                <ModerationActions materialId={material.id} canApprove={false} canDelete />
              </div>
            </section>
          ) : null}
        </aside>
      </div>
    </div>
  );
}
