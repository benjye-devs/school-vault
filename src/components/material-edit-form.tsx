'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { FolderInput, Save } from 'lucide-react';
import { readPayload, uploadError } from '@/lib/direct-upload';

interface CourseOption {
  id: string;
  courseName: string;
  courseCode: string | null;
  academicYear: string;
  semester: number;
  /** Topic folders that already exist in this course. */
  topics: string[];
}

export interface EditableMaterial {
  id: string;
  title: string;
  topic: string | null;
  description: string | null;
  lecturerName: string | null;
  courseId: string;
  academicYear: string;
  semester: number;
}

/**
 * Edit a material's details and move it between folders.
 *
 * Changing the topic is a housekeeping move and leaves an approved file
 * approved. Administrators can also move the whole record into another course;
 * representatives see their course as fixed because upload rights are checked
 * per course on the server.
 */
export function MaterialEditForm({
  material,
  courses,
  canMoveCourse,
}: {
  material: EditableMaterial;
  courses: CourseOption[];
  canMoveCourse: boolean;
}) {
  const router = useRouter();
  const [courseId, setCourseId] = useState(material.courseId);
  const [topic, setTopic] = useState(material.topic ?? '');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const selectedCourse = useMemo(
    () => courses.find((course) => course.id === courseId) ?? courses[0],
    [courses, courseId],
  );

  const suggestions = useMemo(
    () =>
      (selectedCourse?.topics ?? []).filter(
        (entry) => entry.toLowerCase() !== topic.trim().toLowerCase(),
      ),
    [selectedCourse, topic],
  );

  const listId = `material-topic-options-${material.id}`;
  const academicYear = selectedCourse?.academicYear ?? material.academicYear;
  const semester = selectedCourse?.semester ?? material.semester;

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);

    const form = new FormData(event.currentTarget);
    // The server ignores a missing courseId, which is what a representative
    // sends because their course is not theirs to change.
    if (!canMoveCourse) form.delete('courseId');

    try {
      const response = await fetch(`/api/materials/${material.id}`, {
        method: 'PATCH',
        body: form,
      });
      const payload = await readPayload(response);
      if (!response.ok) {
        setError(uploadError(response, payload, 'The changes could not be saved.'));
        return;
      }
      router.push(`/materials/${material.id}`);
      router.refresh();
    } catch {
      setError('Could not reach the server. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="cv-card overflow-hidden">
      <div className="border-b border-line bg-surface-2/20 px-5 py-5 sm:px-6">
        <p className="text-xs font-semibold uppercase tracking-[0.08em] text-accent-hover">Edit details</p>
        <h2 className="mt-2 text-lg font-semibold text-navy">Update material information</h2>
        <p className="mt-1 text-sm leading-6 text-muted">Make changes carefully. Existing review and permission rules still apply.</p>
      </div>
      <div className="space-y-6 p-5 sm:p-6">
        {error ? (
          <p role="alert" className="rounded-xl border border-danger/15 bg-danger-soft px-4 py-3 text-sm text-danger">
            {error}
          </p>
        ) : null}

        {!canMoveCourse ? (
          <p className="rounded-xl border border-line bg-surface-2/30 px-4 py-3 text-sm text-muted">
            Moving this file to another folder keeps it approved. Changing its title, description, or lecturer sends it back for administrator review.
          </p>
        ) : null}

        <section className="space-y-4">
          <div>
            <p className="text-sm font-semibold text-navy">Material details</p>
            <p className="text-sm text-muted">Keep the title and metadata clear for students.</p>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label className="cv-label" htmlFor="title">Title</label>
              <input id="title" name="title" className="cv-input" defaultValue={material.title} maxLength={300} required />
            </div>

            <div className="sm:col-span-2">
              <label className="cv-label" htmlFor="courseId">Course folder</label>
              {canMoveCourse ? (
                <select id="courseId" name="courseId" className="cv-input" value={courseId} onChange={(event) => { setCourseId(event.target.value); setTopic(''); }}>
                  {courses.map((course) => (
                    <option key={course.id} value={course.id}>
                      {course.courseCode ? `${course.courseCode} — ` : ''}{course.courseName} ({course.academicYear}, semester {course.semester})
                    </option>
                  ))}
                </select>
              ) : (
                <p className="cv-input flex min-h-11 items-center bg-surface-2/40 text-muted">
                  {selectedCourse ? `${selectedCourse.courseCode ? `${selectedCourse.courseCode} — ` : ''}${selectedCourse.courseName}` : 'Current course'}
                </p>
              )}
              {canMoveCourse && selectedCourse ? <p className="mt-2 text-xs text-faint">Moving to another course also updates the term to {academicYear}, semester {semester}.</p> : null}
            </div>

            <div className="sm:col-span-2">
              <label className="cv-label" htmlFor="topic">Topic folder</label>
              <input id="topic" name="topic" className="cv-input" value={topic} onChange={(event) => setTopic(event.target.value)} placeholder="e.g. Week 1 — leave empty for Unfiled" maxLength={300} list={suggestions.length > 0 ? listId : undefined} autoComplete="off" />
              {suggestions.length > 0 ? (
                <>
                  <datalist id={listId}>{suggestions.map((entry) => <option key={entry} value={entry} />)}</datalist>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {suggestions.map((entry) => (
                      <button key={entry} type="button" className="rounded-full border border-line bg-surface-2 px-3 py-1 text-xs text-navy transition hover:border-line-strong hover:text-accent" onClick={() => setTopic(entry)}>
                        {entry}
                      </button>
                    ))}
                  </div>
                </>
              ) : null}
              <p className="mt-2 flex items-center gap-1.5 text-xs text-faint">
                <FolderInput size={13} />
                {topic.trim().length === 0 ? 'Empty moves this file to the course’s Unfiled folder.' : 'Saving moves this file into the folder above.'}
              </p>
            </div>

            <div>
              <span className="cv-label">Academic year</span>
              <p className="cv-input flex min-h-11 items-center bg-surface-2/40 text-muted">{academicYear}</p>
              <input type="hidden" name="academicYear" value={academicYear} />
            </div>
            <div>
              <span className="cv-label">Semester</span>
              <p className="cv-input flex min-h-11 items-center bg-surface-2/40 text-muted">{semester}</p>
              <input type="hidden" name="semester" value={String(semester)} />
            </div>

            <div className="sm:col-span-2">
              <label className="cv-label" htmlFor="description">Description <span className="font-normal text-faint">(optional)</span></label>
              <textarea id="description" name="description" className="cv-input min-h-28 resize-y" defaultValue={material.description ?? ''} maxLength={5000} placeholder="What does this file cover?" />
            </div>
            <div className="sm:col-span-2">
              <label className="cv-label" htmlFor="lecturerName">Lecturer <span className="font-normal text-faint">(optional)</span></label>
              <input id="lecturerName" name="lecturerName" className="cv-input" defaultValue={material.lecturerName ?? ''} maxLength={200} />
            </div>
          </div>
        </section>

        <div className="flex flex-col-reverse gap-3 border-t border-line pt-5 sm:flex-row sm:justify-end">
          <Link href={`/materials/${material.id}`} className="cv-btn cv-btn-ghost">Cancel</Link>
          <button type="submit" className="cv-btn cv-btn-primary sm:min-w-40" disabled={busy}>
            <Save size={16} />
            {busy ? 'Saving…' : 'Save changes'}
          </button>
        </div>
      </div>
    </form>
  );
}
