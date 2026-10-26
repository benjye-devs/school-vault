import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import Link from 'next/link';
import { ChevronRight, Folder, Upload } from 'lucide-react';
import { canUploadIntoCourse, requirePageActor } from '@/server/auth/guards';
import { getCourse } from '@/server/services/catalog';
import {
  UNFILED_TOPIC,
  listCourseTopics,
  listMaterials,
} from '@/server/services/materials';
import { DetailRow, EmptyState, PageHeader } from '@/components/ui';
import { MaterialList } from '@/components/material-card';
import { TopicFolders } from '@/components/topic-folders';
import { semesterLabel } from '@/lib/format';

export const metadata: Metadata = { title: 'Course' };

export default async function CoursePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ topic?: string }>;
}) {
  const actor = await requirePageActor();
  const { id } = await params;
  const { topic: rawTopic } = await searchParams;
  // A blank `?topic=` is treated as no drill-down at all, so the filter can
  // never silently fall through to "every material in the course".
  const topic = rawTopic && rawTopic.length > 0 ? rawTopic : undefined;

  let course;
  try {
    course = await getCourse(actor, id);
  } catch {
    notFound();
  }

  const canUploadHere = await canUploadIntoCourse(actor, course.id);
  const uploadHref = `/upload?courseId=${course.id}${
    topic && topic !== UNFILED_TOPIC ? `&topic=${encodeURIComponent(topic)}` : ''
  }`;

  const sortByNewest = (a: { createdAt: string }, b: { createdAt: string }) =>
    b.createdAt.localeCompare(a.createdAt);

  /** A course is a folder; its topics are the folders inside it. */
  async function folderView() {
    const folders = await listCourseTopics(actor, course!.id);
    // Most recent uploads first, so the folder list reads like a shelf.
    const recent = await listMaterials(actor, { courseId: course!.id, pageSize: 50 });
    const latest = new Map<string, string>();
    for (const material of recent.items) {
      const key = material.topic?.trim() ? material.topic.trim().toLowerCase() : UNFILED_TOPIC;
      if (!latest.has(key)) latest.set(key, material.createdAt);
    }
    folders.sort((a, b) => {
      const aKey = a.topic ? a.topic.toLowerCase() : UNFILED_TOPIC;
      const bKey = b.topic ? b.topic.toLowerCase() : UNFILED_TOPIC;
      // Unfiled always sits last.
      if (aKey === UNFILED_TOPIC) return 1;
      if (bKey === UNFILED_TOPIC) return -1;
      return (latest.get(bKey) ?? '').localeCompare(latest.get(aKey) ?? '');
    });
    return folders;
  }

  async function topicView(folderTopic: string) {
    const isUnfiled = folderTopic === UNFILED_TOPIC;
    const page = await listMaterials(actor, {
      courseId: course!.id,
      topic: isUnfiled ? UNFILED_TOPIC : folderTopic,
      pageSize: 50,
    });
    page.items.sort(sortByNewest);
    return page;
  }

  const folders = topic === undefined ? await folderView() : [];
  const selected = topic === undefined ? null : await topicView(topic);
  const topicLabel = topic === UNFILED_TOPIC ? 'Unfiled' : topic;

  return (
    <div className="space-y-6">
      <nav className="flex flex-wrap items-center gap-1 text-sm text-muted">
        <Link href="/courses" className="hover:text-accent">
          Courses
        </Link>
        <ChevronRight size={14} className="text-faint" />
        {topic === undefined ? (
          <span className="text-ink">{course.courseName}</span>
        ) : (
          <>
            <Link href={`/courses/${course.id}`} className="hover:text-accent">
              {course.courseName}
            </Link>
            <ChevronRight size={14} className="text-faint" />
            <span className="text-ink">{topicLabel}</span>
          </>
        )}
      </nav>

      <PageHeader
        title={topic === undefined ? course.courseName : `${topicLabel}`}
        description={
          <>
            {course.courseCode ? <span className="font-mono">{course.courseCode} · </span> : null}
            {semesterLabel(course.semester)} · {course.academicYear}
            {course.lecturerName ? ` · ${course.lecturerName}` : ''}
          </>
        }
        actions={
          canUploadHere ? (
            <Link href={uploadHref} className="cv-btn cv-btn-primary">
              <Upload size={16} />
              Upload a slide
            </Link>
          ) : undefined
        }
      />

      {course.description ? (
        <p className="max-w-3xl text-sm leading-relaxed text-muted">{course.description}</p>
      ) : null}

      {topic === undefined ? (
        <section>
          <h2 className="mb-1 text-sm font-semibold text-navy">
            Topics ({folders.length})
          </h2>
          <p className="mb-3 text-xs text-faint">
            Open a folder to see the slides filed under that topic.
          </p>
          {folders.length === 0 ? (
            <EmptyState
              title="No material for this course yet"
              description={
                canUploadHere
                  ? 'Nothing has been shared for this course yet. Upload the first slides, and file them under a topic to start a folder.'
                  : 'Nothing has been shared for this course. Students can ask for material from the requests page.'
              }
              action={
                canUploadHere ? (
                  <Link href={uploadHref} className="cv-btn cv-btn-primary">
                    <Upload size={16} />
                    Upload a slide
                  </Link>
                ) : undefined
              }
            />
          ) : (
            <TopicFolders courseId={course.id} folders={folders} />
          )}
        </section>
      ) : (
        <section>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-navy">
              <Folder size={15} className="text-accent" />
              {selected && selected.total > 0
                ? `${selected.total} ${selected.total === 1 ? 'item' : 'items'}`
                : 'Nothing here'}
            </h2>
            <Link href={`/courses/${course.id}`} className="cv-btn cv-btn-ghost px-2 py-1 text-xs">
              Back to topics
            </Link>
          </div>
          {!selected || selected.items.length === 0 ? (
            <EmptyState
              title="This folder is empty"
              description={
                canUploadHere
                  ? 'Nothing has been filed under this topic yet. Upload a slide straight into this folder, or head back to the topics and pick another.'
                  : 'Nothing has been filed under this topic yet. Head back to the topics and pick another folder.'
              }
              action={
                canUploadHere ? (
                  <Link href={uploadHref} className="cv-btn cv-btn-primary">
                    <Upload size={16} />
                    Upload into this folder
                  </Link>
                ) : undefined
              }
            />
          ) : (
            <>
              <MaterialList
                materials={selected.items}
                editHref={(material) =>
                  actor.role === 'admin' ||
                  (actor.role === 'course_rep' && material.uploadedBy === actor.id)
                    ? `/materials/${material.id}/edit`
                    : undefined
                }
              />
              {selected.total > selected.items.length ? (
                <p className="mt-3 text-xs text-faint">
                  Showing the {selected.items.length} most recent of {selected.total} items. Use
                  search to narrow the list.
                </p>
              ) : null}
            </>
          )}
        </section>
      )}

      {topic === undefined ? (
        <section className="cv-card p-5">
          <h2 className="text-sm font-semibold">Course details</h2>
          <dl className="mt-2">
            <DetailRow label="Code">{course.courseCode ?? '—'}</DetailRow>
            <DetailRow label="Semester">{semesterLabel(course.semester)}</DetailRow>
            <DetailRow label="Academic year">{course.academicYear}</DetailRow>
            <DetailRow label="Lecturer">{course.lecturerName ?? '—'}</DetailRow>
            <DetailRow label="Status">{course.status === 'active' ? 'Active' : 'Archived'}</DetailRow>
          </dl>
        </section>
      ) : null}
    </div>
  );
}
