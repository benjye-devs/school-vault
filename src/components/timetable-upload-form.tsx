'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { CalendarDays, FileSpreadsheet, Upload } from 'lucide-react';
import { Notice } from '@/components/ui';
import {
  readPayload,
  shouldUploadDirectly,
  uploadDirectly,
  uploadError,
} from '@/lib/direct-upload';

const ACCEPT = '.pdf,.png,.jpg,.jpeg,.xlsx';

type PreviewKind = 'pdf' | 'image' | 'spreadsheet';

interface ActiveTimetable {
  title: string;
  academicYear: string;
  semester: number;
}

function previewKindFor(name: string): PreviewKind | null {
  const extension = name.split('.').pop()?.toLowerCase() ?? '';
  if (extension === 'pdf') return 'pdf';
  if (extension === 'png' || extension === 'jpg' || extension === 'jpeg') return 'image';
  if (extension === 'xlsx') return 'spreadsheet';
  return null;
}

/**
 * Upload a timetable document.
 *
 * The selected file is previewed locally before the form is submitted, so an
 * administrator can check it before it becomes official and a representative
 * can check it before proposing it.
 */
export function TimetableUploadForm({
  mode,
  active,
  maxUploadMb,
}: {
  mode: 'admin' | 'rep';
  active: ActiveTimetable | null;
  maxUploadMb: number;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState<{
    url: string;
    kind: PreviewKind;
    name: string;
    size: number;
  } | null>(null);

  const years = useMemo(() => {
    const current = new Date().getFullYear();
    const set = new Set<string>();
    if (active) set.add(active.academicYear);
    set.add(`${current}/${current + 1}`);
    set.add(`${current - 1}/${current}`);
    set.add(`${current + 1}/${current + 2}`);
    return [...set].sort().reverse();
  }, [active]);

  // Object URLs are only valid until revoked; release the previous one both
  // when another file is chosen and when the form unmounts.
  useEffect(() => {
    return () => {
      if (selected) URL.revokeObjectURL(selected.url);
    };
  }, [selected]);

  function chooseFile(file: File | null) {
    setError(null);
    if (selected) URL.revokeObjectURL(selected.url);
    if (!file) {
      setSelected(null);
      return;
    }
    const kind = previewKindFor(file.name);
    if (!kind) {
      setSelected(null);
      setError('Choose a PDF, PNG, JPEG or XLSX file.');
      return;
    }
    setSelected({
      url: URL.createObjectURL(file),
      kind,
      name: file.name,
      size: file.size,
    });
  }

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const file = form.get('file');
    if (!(file instanceof File) || file.size === 0) {
      setError('Please choose a timetable file.');
      return;
    }

    if (file.size > maxUploadMb * 1024 * 1024) {
      setError(`That file is too large. The maximum upload size is ${maxUploadMb} MB.`);
      return;
    }

    setBusy(true);
    setError(null);

    const text = (name: string): string => {
      const value = form.get(name);
      return typeof value === 'string' ? value : '';
    };
    const details = {
      academicYear: text('academicYear'),
      semester: Number.parseInt(text('semester'), 10),
      title: text('title'),
      description: text('description') || null,
    };

    let stage = 'preparing the upload';
    try {
      let uploaded = false;

      if (shouldUploadDirectly(file)) {
        stage = 'sending the file to storage';
        const outcome = await uploadDirectly({
          file,
          prepareUrl: '/api/timetables/upload-url',
          prepareBody: { filename: file.name, size: file.size, type: file.type || null },
          finalizeUrl: '/api/timetables/finalize',
          idField: 'timetableId',
          finalizeBody: (timetableId) => ({
            ...details,
            timetableId,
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
        const response = await fetch('/api/timetables', { method: 'POST', body: form });
        const payload = await readPayload(response);
        if (!response.ok) {
          setError(uploadError(response, payload, 'The timetable was not accepted.'));
          return;
        }
      }

      router.push(mode === 'admin' ? '/timetable/published?published=1' : '/timetable/published?proposed=1');
      router.refresh();
    } catch (error) {
      console.error(`Timetable upload failed while ${stage}:`, error);
      const detail = error instanceof Error && error.message ? ` (${error.message})` : '';
      setError(`Could not reach the server. Check your connection and try again.${detail}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="cv-card divide-y divide-line overflow-hidden">
      <section className="space-y-4 p-4 sm:p-5" aria-labelledby="timetable-details-heading">
        <div className="flex items-start gap-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent">
            <CalendarDays size={17} aria-hidden />
          </span>
          <div>
            <h2 id="timetable-details-heading" className="text-sm font-semibold text-navy">
              1 · Timetable details
            </h2>
            <p className="mt-0.5 text-xs text-muted">
              Identify the term this document belongs to and give it a clear title.
            </p>
          </div>
        </div>

        <Notice tone={mode === 'admin' ? 'info' : 'warning'}>
          {mode === 'admin'
            ? 'Publishing makes this timetable official for everyone. The previous version stays in the history.'
            : 'Your upload is a proposal. An administrator must approve it before it replaces the official timetable.'}
        </Notice>
        {error ? (
          <Notice tone="danger" title="Upload not accepted">
            {error}
          </Notice>
        ) : null}

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="cv-label" htmlFor="academicYear">
              Academic year
            </label>
            <select
              id="academicYear"
              name="academicYear"
              className="cv-input"
              required
              defaultValue={active?.academicYear ?? ''}
              disabled={busy}
            >
              <option value="" disabled>
                Choose…
              </option>
              {years.map((year) => (
                <option key={year} value={year}>
                  {year}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="cv-label" htmlFor="semester">
              Semester
            </label>
            <select
              id="semester"
              name="semester"
              className="cv-input"
              required
              defaultValue={active ? String(active.semester) : ''}
              disabled={busy}
            >
              <option value="" disabled>
                Choose…
              </option>
              <option value="1">Semester 1</option>
              <option value="2">Semester 2</option>
              <option value="3">Semester 3</option>
            </select>
          </div>

          <div className="sm:col-span-2">
            <label className="cv-label" htmlFor="title">
              Title
            </label>
            <input
              id="title"
              name="title"
              className="cv-input"
              placeholder="e.g. BSc Information Technology — Semester 1 timetable"
              maxLength={300}
              required
              disabled={busy}
            />
          </div>

          <div className="sm:col-span-2">
            <label className="cv-label" htmlFor="description">
              Description <span className="font-normal text-faint">(optional)</span>
            </label>
            <textarea
              id="description"
              name="description"
              rows={3}
              className="cv-input resize-y leading-6"
              maxLength={5000}
              placeholder="Anything students should know, e.g. practical groups or exam-week changes."
              disabled={busy}
            />
          </div>

          <div className="sm:col-span-2">
            <label className="cv-label" htmlFor="file">
              Timetable document
            </label>
            <input
              id="file"
              name="file"
              type="file"
              accept={ACCEPT}
              required
              disabled={busy}
              onChange={(event) => chooseFile(event.target.files?.[0] ?? null)}
              className="cv-input file:mr-3 file:rounded-md file:border-0 file:bg-surface-2 file:px-2.5 file:py-1 file:text-sm file:text-navy"
            />
            <p className="mt-1 text-xs text-faint">
              PDF, PNG, JPEG or XLSX — up to {maxUploadMb} MB. The timetable is uploaded as a
              document; there is no need to type every lecture.
            </p>
          </div>
        </div>
      </section>

      <section className="space-y-4 p-4 sm:p-5" aria-labelledby="timetable-preview-heading">
        <div className="flex items-center gap-2">
          <FileSpreadsheet size={16} className="text-accent" aria-hidden />
          <h2 id="timetable-preview-heading" className="text-sm font-semibold text-navy">
            2 · Check the document
          </h2>
        </div>

        {selected ? (
          <div className="space-y-3 rounded-xl border border-line bg-surface-2/40 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="min-w-0 break-words text-sm font-medium text-navy">
                Preview: {selected.name}{' '}
                <span className="font-normal text-faint">
                  ({(selected.size / 1024 / 1024).toFixed(1)} MB)
                </span>
              </p>
              <a
                href={selected.url}
                download={selected.name}
                className="cv-btn cv-btn-ghost px-2 py-1 text-xs"
              >
                Download this copy
              </a>
            </div>
            {selected.kind === 'pdf' ? (
              <iframe
                src={selected.url}
                title="Timetable preview"
                className="h-[55dvh] w-full rounded-xl border border-line bg-surface"
              />
            ) : selected.kind === 'image' ? (
              <div className="flex justify-center">
                <img
                  src={selected.url}
                  alt="Timetable preview"
                  className="max-h-[55dvh] w-auto max-w-full rounded-xl border border-line object-contain"
                />
              </div>
            ) : (
              <Notice tone="info">
                Spreadsheets cannot be shown inside the browser. Download this copy to check it in
                Excel before publishing.
              </Notice>
            )}
          </div>
        ) : (
          <p className="rounded-xl border border-dashed border-line bg-surface-2/20 px-4 py-6 text-center text-sm text-muted">
            Choose a file above to preview it here before uploading.
          </p>
        )}
      </section>

      <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:p-5">
        <button type="submit" className="cv-btn cv-btn-primary" disabled={busy}>
          <Upload size={16} />
          {busy
            ? 'Uploading…'
            : mode === 'admin'
              ? 'Publish timetable'
              : 'Submit proposal for approval'}
        </button>
        <p className="text-xs leading-6 text-faint" aria-live="polite">
          {busy
            ? 'Sending the file and saving the timetable details…'
            : mode === 'admin'
              ? active
                ? 'Publishing replaces the currently active timetable. The old version stays in the history.'
                : 'This becomes the active timetable for everyone.'
              : 'An administrator must approve your proposal before it replaces the official timetable.'}
        </p>
      </div>
    </form>
  );
}
