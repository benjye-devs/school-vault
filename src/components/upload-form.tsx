'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Upload } from 'lucide-react';
import {
  readPayload,
  shouldUploadDirectly,
  uploadDirectly,
  uploadError,
} from '@/lib/direct-upload';

interface CourseOption {
  id: string;
  courseName: string;
  courseCode: string | null;
  academicYear: string;
  semester: number;
  /** Topic folders that already exist for this course. */
  topics: string[];
}

const ACCEPT = '.pdf,.ppt,.pptx,.doc,.docx,.jpg,.jpeg,.png,.mp4,.webm,.mov';
const VIDEO_PATTERN = /\.(mp4|webm|mov)$/i;

export function UploadForm({
  courses,
  maxUploadMb,
  maxVideoUploadMb,
  initialCourseId,
  lockCourse = false,
  initialTopic = '',
}: {
  courses: CourseOption[];
  maxUploadMb: number;
  /** Videos are allowed a larger ceiling than documents. */
  maxVideoUploadMb: number;
  /** Pre-select a course, e.g. when arriving from that course's page. */
  initialCourseId?: string;
  /** Hide the course picker and upload only into {@link initialCourseId}. */
  lockCourse?: boolean;
  /** Pre-fill the topic folder, e.g. when uploading into an open folder. */
  initialTopic?: string;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [fileName, setFileName] = useState<string | null>(null);
  const [courseId, setCourseId] = useState(initialCourseId ?? '');

  const years = useMemo(() => {
    const set = new Set<string>(courses.map((course) => course.academicYear));
    const current = new Date().getFullYear();
    set.add(`${current}/${current + 1}`);
    set.add(`${current - 1}/${current}`);
    return [...set].sort().reverse();
  }, [courses]);

  const selectedCourse = useMemo(
    () => courses.find((course) => course.id === courseId),
    [courses, courseId],
  );
  const topics = selectedCourse?.topics ?? [];
  const topicListId = 'topic-options';
  const initialYear = selectedCourse?.academicYear ?? '';
  const initialSemester = selectedCourse ? String(selectedCourse.semester) : '';

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const file = form.get('file');
    if (!(file instanceof File) || file.size === 0) {
      setError('Please choose a file to upload.');
      return;
    }

    const limitMb = VIDEO_PATTERN.test(file.name) ? maxVideoUploadMb : maxUploadMb;
    const maxBytes = limitMb * 1024 * 1024;
    if (file.size > maxBytes) {
      setError(`That file is too large. The maximum upload size is ${limitMb} MB.`);
      return;
    }

    setBusy(true);
    setError(null);
    setMessage(null);

    const text = (name: string): string => {
      const value = form.get(name);
      return typeof value === 'string' ? value : '';
    };
    const details = {
      courseId: text('courseId'),
      title: text('title'),
      topic: text('topic') || null,
      description: text('description') || null,
      lecturerName: text('lecturerName') || null,
      academicYear: text('academicYear'),
      semester: Number.parseInt(text('semester'), 10),
    };

    let stage = 'preparing the upload';
    try {
      let uploaded = false;

      if (shouldUploadDirectly(file)) {
        stage = 'sending the file to storage';
        const outcome = await uploadDirectly({
          file,
          prepareUrl: '/api/materials/upload-url',
          prepareBody: {
            courseId: details.courseId,
            filename: file.name,
            size: file.size,
            type: file.type || null,
          },
          finalizeUrl: '/api/materials/finalize',
          idField: 'materialId',
          finalizeBody: (materialId) => ({
            ...details,
            materialId,
            filename: file.name,
            size: file.size,
            type: file.type || null,
          }),
        });

        if (outcome.status === 'failed') {
          setError(outcome.message);
          return;
        }
        uploaded = outcome.status === 'uploaded';
      }

      if (!uploaded) {
        stage = 'uploading the file to the server';
        const response = await fetch('/api/materials', { method: 'POST', body: form });
        const payload = await readPayload(response);
        if (!response.ok) {
          setError(uploadError(response, payload, 'The upload was not accepted.'));
          return;
        }
      }

      setMessage('Uploaded. Your submission is waiting for an administrator to review it.');
      setFileName(null);
      formElement.reset();
      router.refresh();
    } catch (error) {
      console.error(`Material upload failed while ${stage}:`, error);
      const detail = error instanceof Error && error.message ? ` (${error.message})` : '';
      setError(`Could not reach the server. Check your connection and try again.${detail}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="cv-card overflow-hidden">
      <div className="border-b border-line bg-surface-2/20 px-5 py-5 sm:px-6">
        <p className="text-xs font-semibold uppercase tracking-[0.08em] text-accent-hover">Upload workflow</p>
        <h2 className="mt-2 text-lg font-semibold text-navy">Share a course resource</h2>
        <p className="mt-1 max-w-2xl text-sm leading-6 text-muted">
          Add clear details so students can find the material quickly. Submissions remain subject to your existing permissions and review rules.
        </p>
      </div>

      <div className="space-y-6 p-5 sm:p-6">
        {error ? (
          <p role="alert" className="rounded-xl border border-danger/15 bg-danger-soft px-4 py-3 text-sm text-danger">
            {error}
          </p>
        ) : null}
        {message ? (
          <p role="status" className="rounded-xl border border-ok/15 bg-ok-soft px-4 py-3 text-sm text-ok">
            {message}
          </p>
        ) : null}

        <section className="space-y-4">
          <div>
            <p className="text-sm font-semibold text-navy">1. Course and term</p>
            <p className="text-sm text-muted">Confirm where this material belongs.</p>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label className="cv-label" htmlFor="courseId">Course</label>
              {lockCourse ? (
                <>
                  <input type="hidden" name="courseId" value={courseId} />
                  <p className="cv-input flex min-h-11 items-center bg-surface-2/40 text-muted" id="courseId">
                    {selectedCourse
                      ? `${selectedCourse.courseCode ? `${selectedCourse.courseCode} — ` : ''}${selectedCourse.courseName} (${selectedCourse.academicYear}, semester ${selectedCourse.semester})`
                      : 'Course'}
                  </p>
                </>
              ) : (
                <select
                  id="courseId"
                  name="courseId"
                  className="cv-input"
                  required
                  value={courseId}
                  onChange={(event) => setCourseId(event.target.value)}
                >
                  <option value="" disabled>Choose a course…</option>
                  {courses.map((course) => (
                    <option key={course.id} value={course.id}>
                      {course.courseCode ? `${course.courseCode} — ` : ''}
                      {course.courseName} ({course.academicYear}, semester {course.semester})
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div>
              <label className="cv-label" htmlFor="academicYear">Academic year</label>
              <select id="academicYear" name="academicYear" className="cv-input" required defaultValue={years.includes(initialYear) ? initialYear : ''} key={`year-${initialYear}`}>
                <option value="" disabled>Choose…</option>
                {years.map((year) => <option key={year} value={year}>{year}</option>)}
              </select>
            </div>
            <div>
              <label className="cv-label" htmlFor="semester">Semester</label>
              <select id="semester" name="semester" className="cv-input" required defaultValue={initialSemester} key={`sem-${initialSemester}`}>
                <option value="" disabled>Choose…</option>
                <option value="1">Semester 1</option>
                <option value="2">Semester 2</option>
                <option value="3">Semester 3</option>
              </select>
            </div>
          </div>
        </section>

        <section className="space-y-4 border-t border-line pt-6">
          <div>
            <p className="text-sm font-semibold text-navy">2. Material details</p>
            <p className="text-sm text-muted">Give the file a clear title and helpful context.</p>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label className="cv-label" htmlFor="title">Title</label>
              <input id="title" name="title" className="cv-input" placeholder="e.g. Week 4 — Normalisation and SQL joins" maxLength={300} required />
            </div>
            <div className="sm:col-span-2">
              <label className="cv-label" htmlFor="topic">Topic folder <span className="font-normal text-faint">(optional)</span></label>
              <input
                id="topic"
                name="topic"
                className="cv-input"
                placeholder={courseId ? (topics.length > 0 ? 'Pick an existing folder or type a new name' : 'e.g. Functional dependencies') : 'Choose a course first'}
                maxLength={300}
                list={topics.length > 0 ? topicListId : undefined}
                autoComplete="off"
                defaultValue={initialTopic}
              />
              {topics.length > 0 ? (
                <datalist id={topicListId}>{topics.map((topic) => <option key={topic} value={topic} />)}</datalist>
              ) : null}
              <p className="mt-2 text-xs leading-5 text-faint">
                {topics.length > 0 ? 'Use an existing folder for consistency, or type a new name to create one.' : 'Materials with the same topic are grouped into a folder on the course page.'}
              </p>
              {topics.length > 0 ? (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {topics.map((topic) => (
                    <button
                      key={topic}
                      type="button"
                      className="rounded-full border border-line bg-surface-2 px-3 py-1 text-xs text-navy transition hover:border-line-strong hover:text-accent"
                      onClick={() => {
                        const input = document.getElementById('topic') as HTMLInputElement | null;
                        if (input) {
                          input.value = topic;
                          input.dispatchEvent(new Event('input', { bubbles: true }));
                          input.focus();
                        }
                      }}
                    >
                      {topic}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
            <div className="sm:col-span-2">
              <label className="cv-label" htmlFor="lecturerName">Lecturer <span className="font-normal text-faint">(optional)</span></label>
              <input id="lecturerName" name="lecturerName" className="cv-input" maxLength={200} />
            </div>
            <div className="sm:col-span-2">
              <label className="cv-label" htmlFor="description">Description <span className="font-normal text-faint">(optional)</span></label>
              <textarea id="description" name="description" rows={4} className="cv-input resize-y" maxLength={5000} placeholder="What does this material cover?" />
            </div>
          </div>
        </section>

        <section className="space-y-4 border-t border-line pt-6">
          <div>
            <p className="text-sm font-semibold text-navy">3. File</p>
            <p className="text-sm text-muted">Select the file students will preview or download.</p>
          </div>
          <div className="rounded-2xl border border-dashed border-line-strong bg-surface-2/20 p-4 sm:p-5">
            <label className="cv-label" htmlFor="file">File</label>
            <input
              id="file"
              name="file"
              type="file"
              accept={ACCEPT}
              required
              onChange={(event) => {
                const file = event.target.files?.[0];
                setFileName(file ? `${file.name} (${(file.size / 1024 / 1024).toFixed(1)} MB)` : null);
              }}
              className="cv-input file:mr-3 file:rounded-lg file:border-0 file:bg-navy file:px-3 file:py-2 file:text-sm file:font-medium file:text-white"
            />
            <p className="mt-3 text-xs leading-5 text-faint">
              PDF, PPT, PPTX, DOC, DOCX, JPG, JPEG, PNG, MP4, WEBM or MOV. Documents up to {maxUploadMb} MB, videos up to {maxVideoUploadMb} MB.
            </p>
            {fileName ? <p className="mt-2 text-sm font-medium text-navy">Selected: {fileName}</p> : null}
          </div>
        </section>

        <div className="flex flex-col gap-3 border-t border-line pt-5 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-xs leading-5 text-faint">
            {busy ? 'Uploading your file. Please keep this page open until the submission completes.' : 'Submissions are reviewed according to existing platform rules before students can see them.'}
          </p>
          <button type="submit" className="cv-btn cv-btn-primary sm:min-w-44" disabled={busy}>
            <Upload size={16} />
            {busy ? 'Uploading…' : 'Upload for review'}
          </button>
        </div>
      </div>
    </form>
  );
}
