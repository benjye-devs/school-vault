import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import Link from 'next/link';
import { ChevronRight, Folder, Library, Upload } from 'lucide-react';
import { canUploadIntoCourse, requirePageActor } from '@/server/auth/guards';
import { getMyCourse } from '@/server/services/catalog';
import { listFolderTree } from '@/server/services/folders';
import { UNFILED_TOPIC, listCourseLibrary, listMaterials } from '@/server/services/materials';
import { UNFILED_FOLDER, folderKey, normaliseFolderPath, splitPath } from '@/server/folders/path';
import type { FolderNode } from '@/lib/types';
import { DetailRow, EmptyState, PageHeader } from '@/components/ui';
import { MaterialList } from '@/components/material-card';
import { CourseLibrary } from '@/components/course-library';
import { CoursePersonnel } from '@/components/course-personnel';
import { FolderGrid, type FolderCard } from '@/components/folder-grid';
import { FolderContents } from '@/components/folder-contents';
import { semesterLabel } from '@/lib/format';

export const metadata: Metadata = { title: 'Course' };

type CourseView =
  | { kind: 'root' }
  | { kind: 'unfiled' }
  | { kind: 'folder'; node: FolderNode }
  | { kind: 'missing'; path: string };

function toCard(folder: FolderNode): FolderCard {
  return {
    path: folder.path,
    name: folder.name,
    description: folder.description,
    fileCount: folder.fileCount,
    subfolderCount: folder.subfolderCount,
    totalFileCount: folder.totalFileCount,
  };
}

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
    course = await getMyCourse(actor, id);
  } catch {
    notFound();
  }

  const tree = await listFolderTree(actor, course.id);
  const isAdmin = actor.role === 'admin';

  let view: CourseView = { kind: 'root' };
  if (topic !== undefined) {
    if (topic === UNFILED_FOLDER) {
      view = { kind: 'unfiled' };
    } else {
      let normalised: string | null = null;
      try {
        normalised = normaliseFolderPath(topic);
      } catch {
        normalised = null;
      }
      const node = normalised
        ? tree.folders.find((folder) => folderKey(folder.path) === folderKey(normalised))
        : undefined;
      view = node
        ? { kind: 'folder', node }
        : { kind: 'missing', path: normalised ?? topic };
    }
  }

  const library = view.kind === 'root' ? await listCourseLibrary(actor, course.id) : [];
  const libraryEditHrefs: Record<string, string> = {};
  for (const material of library) {
    if (actor.role === 'admin' || (actor.role === 'course_rep' && material.uploadedBy === actor.id)) {
      libraryEditHrefs[material.id] = `/materials/${material.id}/edit`;
    }
  }

  const selectedNode = view.kind === 'folder' ? view.node : null;
  const selectedKey = selectedNode ? folderKey(selectedNode.path) : null;

  const childFolders =
    view.kind === 'folder' && selectedKey
      ? tree.folders.filter(
          (folder) => folder.parentPath && folderKey(folder.parentPath) === selectedKey,
        )
      : view.kind === 'root'
        ? tree.folders.filter((folder) => folder.parentPath === null)
        : [];

  const cards: FolderCard[] = childFolders.map(toCard);
  if (view.kind === 'root' && tree.unfiledCount > 0) {
    cards.push({
      path: null,
      name: 'Unfiled',
      description: 'Material that has not been filed in a folder.',
      fileCount: tree.unfiledCount,
      subfolderCount: 0,
      totalFileCount: tree.unfiledCount,
    });
  }

  const canUploadHere = await canUploadIntoCourse(actor, course.id);
  const uploadHref = `/upload?courseId=${course.id}${
    selectedNode ? `&topic=${encodeURIComponent(selectedNode.path)}` : ''
  }`;

  const selected =
    view.kind === 'folder'
      ? await listMaterials(actor, {
          courseId: course.id,
          topic: view.node.path,
          pageSize: 50,
        })
      : view.kind === 'unfiled'
        ? await listMaterials(actor, {
            courseId: course.id,
            topic: UNFILED_TOPIC,
            pageSize: 50,
          })
        : null;

  if (selected) selected.items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  const crumbs =
    view.kind === 'folder'
      ? splitPath(view.node.path).map((segment, index, segments) => ({
          name: segment,
          path: segments.slice(0, index + 1).join('/'),
        }))
      : [];

  const title =
    view.kind === 'root'
      ? course.courseName
      : view.kind === 'unfiled'
        ? 'Unfiled'
        : view.kind === 'folder'
          ? view.node.name
          : 'Folder not found';

  const backHref =
    selectedNode?.parentPath
      ? `/courses/${course.id}?topic=${encodeURIComponent(selectedNode.parentPath)}`
      : `/courses/${course.id}`;

  return (
    <div className="space-y-8">
      <nav className="flex flex-wrap items-center gap-1.5 text-sm text-muted">
        <Link href="/courses" className="transition hover:text-accent">
          Courses
        </Link>
        <ChevronRight size={14} className="text-faint" />
        {view.kind === 'root' ? (
          <span className="font-medium text-navy">{course.courseName}</span>
        ) : (
          <>
            <Link href={`/courses/${course.id}`} className="transition hover:text-accent">
              {course.courseName}
            </Link>
            {view.kind === 'folder'
              ? crumbs.map((crumb, index) => (
                  <span key={crumb.path} className="flex items-center gap-1">
                    <ChevronRight size={14} className="text-faint" />
                    {index === crumbs.length - 1 ? (
                      <span className="font-medium text-navy">{crumb.name}</span>
                    ) : (
                      <Link
                        href={`/courses/${course.id}?topic=${encodeURIComponent(crumb.path)}`}
                        className="transition hover:text-accent"
                      >
                        {crumb.name}
                      </Link>
                    )}
                  </span>
                ))
              : view.kind === 'unfiled' || view.kind === 'missing' ? (
                  <>
                    <ChevronRight size={14} className="text-faint" />
                    <span className="text-ink">{view.kind === 'unfiled' ? 'Unfiled' : 'Not found'}</span>
                  </>
                ) : null}
          </>
        )}
      </nav>

      <PageHeader
        title={title}
        description={
          <>
            {course.courseCode ? <span className="font-mono">{course.courseCode} · </span> : null}
            {view.kind === 'folder' ? (
              <>
                {view.node.path}
                <span aria-hidden> · </span>
                {view.node.fileCount} {view.node.fileCount === 1 ? 'file' : 'files'}
                <span aria-hidden> · </span>
                {view.node.subfolderCount}{' '}
                {view.node.subfolderCount === 1 ? 'subfolder' : 'subfolders'}
              </>
            ) : (
              <>
                {semesterLabel(course.semester)} · {course.academicYear}
                {course.lecturerName ? ` · ${course.lecturerName}` : ''}
              </>
            )}
          </>
        }
        actions={
          canUploadHere && view.kind !== 'missing' ? (
            <Link href={uploadHref} className="cv-btn cv-btn-primary">
              <Upload size={16} />
              Upload a slide
            </Link>
          ) : undefined
        }
      />

      {view.kind === 'root' && course.description ? (
        <p className="max-w-3xl text-sm leading-relaxed text-muted">{course.description}</p>
      ) : null}

      {view.kind === 'root' ? (
        <>
          <CoursePersonnel
            lecturerName={course.lecturerName}
            representativeNames={course.representativeNames}
          />

          <section className="space-y-3" aria-labelledby="learning-materials-heading">
            <div className="flex flex-wrap items-end justify-between gap-2">
              <div>
                <h2
                  id="learning-materials-heading"
                  className="flex items-center gap-2 text-sm font-semibold text-navy"
                >
                  <Library size={16} className="text-accent" aria-hidden />
                  Learning materials
                </h2>
                <p className="mt-0.5 text-xs text-faint">
                  Grouped by the folder names this course uses. Unfiled resources appear under
                  Other resources.
                </p>
              </div>
            </div>
            <CourseLibrary materials={library} editHrefs={libraryEditHrefs} />
          </section>
        </>
      ) : null}

      {view.kind === 'missing' ? (
        <EmptyState
          title="That folder is no longer here"
          description={`“${view.path}” has no material this account can see. It may have been renamed, emptied or deleted.`}
          action={
            <Link href={`/courses/${course.id}`} className="cv-btn cv-btn-secondary">
              Back to folders
            </Link>
          }
        />
      ) : null}

      {view.kind !== 'missing' ? (
        <>
          {cards.length > 0 ? (
            <section>
              <div className="mb-2 flex flex-wrap items-end justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-navy">
                    {view.kind === 'root' ? 'Browse by folder' : 'Subfolders'}{' '}
                    <span className="font-normal text-faint">({cards.length})</span>
                  </h2>
                  <p className="mt-0.5 text-xs text-faint">
                    {isAdmin
                      ? 'Open a folder, or use the three-dot menu to rename, edit, move, copy or delete it.'
                      : 'Open a folder to see the resources filed inside it.'}
                  </p>
                </div>
                {view.kind !== 'root' ? (
                  <Link href={backHref} className="cv-btn cv-btn-ghost px-2 py-1 text-xs">
                    <Folder size={14} />
                    {selectedNode?.parentPath ? 'Back to parent folder' : 'Back to topics'}
                  </Link>
                ) : null}
              </div>
              <FolderGrid
                courseId={course.id}
                folders={cards}
                paths={tree.paths}
                canManage={isAdmin}
              />
            </section>
          ) : view.kind === 'root' ? (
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
          ) : null}

          {selected ? (
            <section>
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h2 className="flex items-center gap-2 text-sm font-semibold text-navy">
                  <Folder size={15} className="text-accent" />
                  {selected.total > 0
                    ? `${selected.total} ${selected.total === 1 ? 'file' : 'files'}`
                    : 'No files directly in this folder'}
                </h2>
                {selected.total === 0 && cards.length > 0 ? (
                  <span className="text-xs text-faint">
                    Open a subfolder above to find the material filed deeper.
                  </span>
                ) : null}
              </div>

              {!selected || selected.items.length === 0 ? (
                cards.length === 0 ? (
                  <EmptyState
                    title="This folder is empty"
                    description={
                      canUploadHere
                        ? 'Nothing has been filed under this folder yet. Upload a slide straight into it, or head back to the folders and pick another.'
                        : 'Nothing has been filed under this folder yet. Head back to the folders and pick another.'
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
                ) : null
              ) : isAdmin ? (
                <FolderContents materials={selected.items} paths={tree.paths} />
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
          ) : null}
        </>
      ) : null}

      {view.kind === 'root' ? (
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
