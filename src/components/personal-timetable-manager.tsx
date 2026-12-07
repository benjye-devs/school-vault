'use client';

import { useState, type FormEvent } from 'react';
import { CalendarDays, Plus, Trash2, Upload, Pencil, Check, X } from 'lucide-react';
import type { ExtractedTimetableEntry, PersonalTimetableEntry, PersonalTimetableUpload } from '@/lib/types';
import { EmptyState, Notice, PageHeader } from '@/components/ui';

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

type Phase = 'idle' | 'uploading' | 'review' | 'saving' | 'saved' | 'failed';

interface Props {
  initialEntries: PersonalTimetableEntry[];
  initialUpload: PersonalTimetableUpload | null;
  lastUpdatedAt: string | null;
}

export function PersonalTimetableManager({ initialEntries, initialUpload, lastUpdatedAt }: Props) {
  const [entries, setEntries] = useState(initialEntries);
  const [upload, setUpload] = useState(initialUpload);
  const [phase, setPhase] = useState<Phase>(initialEntries.length > 0 ? 'saved' : 'idle');
  const [error, setError] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<string[]>(initialUpload?.warnings ?? []);
  const [reviewEntries, setReviewEntries] = useState<ExtractedTimetableEntry[]>([]);
  const [selectedDay, setSelectedDay] = useState(new Date().getDay() === 0 ? 6 : new Date().getDay() - 1);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [manualOpen, setManualOpen] = useState(false);
  const [manual, setManual] = useState({
    dayOfWeek: String(selectedDay),
    startTime: '08:00',
    endTime: '09:00',
    courseTitle: '',
    courseCode: '',
    venue: '',
    lecturer: '',
  });

  async function handleUpload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const file = (form.elements.namedItem('file') as HTMLInputElement | null)?.files?.[0];
    if (!file) {
      setError('Please choose a timetable file.');
      return;
    }
    if (file.size > 4 * 1024 * 1024) {
      setError('Timetable file is too large (maximum 4 MB). Please compress the file or add classes manually.');
      return;
    }
    setPhase('uploading');
    setError(null);
    const body = new FormData();
    body.set('file', file);
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 60000);
    let response: Response;
    try {
      response = await fetch('/api/my-timetable/extract', { method: 'POST', body, signal: controller.signal });
    } catch {
      window.clearTimeout(timeout);
      setPhase('failed');
      setError('Timetable processing took too long. Please try a smaller or clearer file.');
      return;
    }
    window.clearTimeout(timeout);
    let data: { ok?: boolean; error?: string; upload?: PersonalTimetableUpload; entries?: ExtractedTimetableEntry[]; warnings?: string[] } = {};
    try {
      const text = await response.text();
      data = text ? JSON.parse(text) : {};
    } catch {
      data = {};
    }
    if (!response.ok) {
      setPhase('failed');
      setError(
        data.error ??
          (response.status === 413
            ? 'Timetable file is too large for automatic processing (maximum 4 MB).'
            : 'Could not process this timetable.'),
      );
      return;
    }
    if (!data.upload || !Array.isArray(data.entries)) {
      setPhase('failed');
      setError('Received an unexpected response while processing this timetable.');
      return;
    }
    setUpload(data.upload);
    setReviewEntries(data.entries);
    setWarnings(data.warnings ?? []);
    setPhase('review');
    form.reset();
  }

  async function handleConfirm() {
    if (!upload) return;
    setPhase('saving');
    setError(null);
    const response = await fetch('/api/my-timetable/confirm', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ uploadId: upload.id, entries: reviewEntries }),
    });
    const data = await response.json();
    if (!response.ok) {
      setPhase('failed');
      setError(data.error ?? 'Could not save the timetable.');
      return;
    }
    setEntries(data.entries);
    setPhase('saved');
    setReviewEntries([]);
  }

  async function handleManualSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    const response = await fetch('/api/my-timetable/entries', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        dayOfWeek: Number(manual.dayOfWeek),
        startTime: manual.startTime,
        endTime: manual.endTime,
        courseTitle: manual.courseTitle,
        courseCode: manual.courseCode || null,
        venue: manual.venue || null,
        lecturer: manual.lecturer || null,
        uncertain: false,
      }),
    });
    const data = await response.json();
    if (!response.ok) {
      setError(data.error ?? 'Could not add the class.');
      return;
    }
    setEntries((current) => [...current, data.entry].sort(sortEntries));
    setManualOpen(false);
    setManual({ ...manual, courseTitle: '', courseCode: '', venue: '', lecturer: '' });
  }

  async function handleDelete(id: string) {
    if (!window.confirm('Delete this class?')) return;
    const response = await fetch(`/api/my-timetable/entries/${id}`, { method: 'DELETE' });
    if (!response.ok) {
      const data = await response.json();
      setError(data.error ?? 'Could not delete the class.');
      return;
    }
    setEntries((current) => current.filter((entry) => entry.id !== id));
  }

  async function handleUpdate(entry: PersonalTimetableEntry, patch: Partial<PersonalTimetableEntry>) {
    const response = await fetch(`/api/my-timetable/entries/${entry.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        dayOfWeek: patch.dayOfWeek ?? entry.dayOfWeek,
        startTime: patch.startTime ?? entry.startTime,
        endTime: patch.endTime ?? entry.endTime,
        courseTitle: patch.courseTitle ?? entry.courseTitle,
        courseCode: patch.courseCode ?? entry.courseCode,
        venue: patch.venue ?? entry.venue,
        lecturer: patch.lecturer ?? entry.lecturer,
        uncertain: patch.uncertain ?? entry.uncertain,
      }),
    });
    const data = await response.json();
    if (!response.ok) {
      setError(data.error ?? 'Could not update the class.');
      return;
    }
    setEntries((current) => current.map((item) => (item.id === entry.id ? data.entry : item)).sort(sortEntries));
    setEditingId(null);
  }

  const grouped = DAYS.map((_, index) => entries.filter((entry) => entry.dayOfWeek === index).sort(sortEntries));
  const dayEntries = grouped[selectedDay] ?? [];

  return (
    <div className="space-y-6 sm:space-y-8">
      <PageHeader
        eyebrow="Academics"
        title="My timetable"
        description="Upload a photo or PDF of your timetable. ClassVault extracts your classes for review, then organises your week."
      />

      {error ? <Notice tone="danger" title="Timetable">{error}</Notice> : null}
      {warnings.length > 0 ? (
        <Notice tone="warning" title="Review carefully">
          {warnings.join(' ')}
        </Notice>
      ) : null}

      <section className="cv-card p-5 sm:p-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-base font-semibold text-navy">Upload timetable</h2>
            <p className="mt-1 text-sm text-muted">
              Supported: JPG, JPEG, PNG, PDF. Your original file is kept and only you can access it.
            </p>
          </div>
          <form onSubmit={handleUpload} className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <input
              name="file"
              type="file"
              accept=".jpg,.jpeg,.png,.pdf,application/pdf,image/*"
              className="cv-input"
              disabled={phase === 'uploading'}
            />
            <button type="submit" className="cv-btn cv-btn-primary" disabled={phase === 'uploading'}>
              <Upload size={16} />
              {phase === 'uploading' ? 'Processing…' : 'Upload timetable'}
            </button>
          </form>
        </div>
        {phase === 'uploading' ? (
          <p className="mt-4 text-sm text-muted" aria-live="polite">
            Uploading and extracting your timetable. This can take a moment.
          </p>
        ) : null}
        {phase === 'failed' ? (
          <p className="mt-4 text-sm text-danger" role="alert">
            Processing failed. You can try another file or add classes manually.
          </p>
        ) : null}
      </section>

      {phase === 'review' ? (
        <section className="cv-card p-5 sm:p-6">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-base font-semibold text-navy">Review extracted classes</h2>
              <p className="mt-1 text-sm text-muted">
                Correct anything that was misread before saving. Uncertain rows are highlighted.
              </p>
            </div>
            <div className="flex gap-2">
              <button type="button" className="cv-btn cv-btn-secondary" onClick={() => setPhase('idle')}>
                Cancel
              </button>
              <button type="button" className="cv-btn cv-btn-primary" onClick={handleConfirm}>
                Confirm timetable
              </button>
            </div>
          </div>

          <div className="mt-4 space-y-3">
            {reviewEntries.map((entry, index) => (
              <div
                key={index}
                className={`rounded-xl border p-3 ${entry.uncertain ? 'border-warn/40 bg-warn-soft/30' : 'border-line bg-surface'}`}
              >
                <div className="grid gap-3 sm:grid-cols-6">
                  <label className="text-xs font-medium text-muted">
                    Day
                    <select
                      className="cv-input mt-1"
                      value={entry.dayOfWeek}
                      onChange={(event) => updateReviewEntry(index, { dayOfWeek: Number(event.target.value) })}
                    >
                      {DAYS.map((day, dayIndex) => (
                        <option key={day} value={dayIndex}>
                          {day}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="text-xs font-medium text-muted">
                    Start
                    <input className="cv-input mt-1" value={entry.startTime} onChange={(event) => updateReviewEntry(index, { startTime: event.target.value })} />
                  </label>
                  <label className="text-xs font-medium text-muted">
                    End
                    <input className="cv-input mt-1" value={entry.endTime} onChange={(event) => updateReviewEntry(index, { endTime: event.target.value })} />
                  </label>
                  <label className="text-xs font-medium text-muted">
                    Code
                    <input className="cv-input mt-1" value={entry.courseCode ?? ''} onChange={(event) => updateReviewEntry(index, { courseCode: event.target.value || null })} />
                  </label>
                  <label className="text-xs font-medium text-muted sm:col-span-2">
                    Course
                    <input className="cv-input mt-1" value={entry.courseTitle} onChange={(event) => updateReviewEntry(index, { courseTitle: event.target.value })} />
                  </label>
                  <label className="text-xs font-medium text-muted">
                    Venue
                    <input className="cv-input mt-1" value={entry.venue ?? ''} onChange={(event) => updateReviewEntry(index, { venue: event.target.value || null })} />
                  </label>
                  <label className="text-xs font-medium text-muted">
                    Lecturer
                    <input className="cv-input mt-1" value={entry.lecturer ?? ''} onChange={(event) => updateReviewEntry(index, { lecturer: event.target.value || null })} />
                  </label>
                  <div className="flex items-end">
                    <button
                      type="button"
                      className="cv-btn cv-btn-danger px-2 py-1 text-xs"
                      onClick={() => setReviewEntries((current) => current.filter((_, itemIndex) => itemIndex !== index))}
                    >
                      <Trash2 size={13} />
                      Remove
                    </button>
                  </div>
                </div>
                {entry.uncertain ? <p className="mt-2 text-xs text-warn">Uncertain extraction — please check.</p> : null}
              </div>
            ))}
            <button
              type="button"
              className="cv-btn cv-btn-secondary"
              onClick={() =>
                setReviewEntries((current) => [
                  ...current,
                  {
                    dayOfWeek: selectedDay,
                    startTime: '08:00',
                    endTime: '09:00',
                    courseCode: null,
                    courseTitle: '',
                    venue: null,
                    lecturer: null,
                    uncertain: true,
                    confidence: 1,
                  },
                ])
              }
            >
              <Plus size={15} />
              Add missing class
            </button>
          </div>
        </section>
      ) : null}

      {entries.length === 0 && phase !== 'review' ? (
        <EmptyState
          icon={<CalendarDays size={28} />}
          title="No personal timetable yet"
          description="Upload a timetable or add classes manually to build your week."
        />
      ) : null}

      {entries.length > 0 ? (
        <>
          <section className="cv-card p-5 sm:p-6">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="text-base font-semibold text-navy">Weekly schedule</h2>
                <p className="mt-1 text-xs text-faint">
                  {lastUpdatedAt ? `Last updated ${new Date(lastUpdatedAt).toLocaleString()}` : 'Not saved yet'}
                </p>
              </div>
              <div className="flex gap-2">
                <button type="button" className="cv-btn cv-btn-secondary" onClick={() => setManualOpen((value) => !value)}>
                  <Plus size={15} />
                  Add class
                </button>
                <label className="cv-btn cv-btn-primary cursor-pointer">
                  <Upload size={15} />
                  Replace timetable
                  <input
                    type="file"
                    className="sr-only"
                    accept=".jpg,.jpeg,.png,.pdf,application/pdf,image/*"
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      if (file) {
                        const form = new FormData();
                        form.set('file', file);
                        void submitFile(form);
                      }
                      event.currentTarget.value = '';
                    }}
                  />
                </label>
              </div>
            </div>

            {manualOpen ? (
              <form onSubmit={handleManualSubmit} className="mt-4 grid gap-3 rounded-xl border border-line bg-surface-2/40 p-4 sm:grid-cols-6">
                <label className="text-xs font-medium text-muted">
                  Day
                  <select className="cv-input mt-1" value={manual.dayOfWeek} onChange={(event) => setManual({ ...manual, dayOfWeek: event.target.value })}>
                    {DAYS.map((day, index) => (
                      <option key={day} value={index}>
                        {day}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="text-xs font-medium text-muted">
                  Start
                  <input className="cv-input mt-1" value={manual.startTime} onChange={(event) => setManual({ ...manual, startTime: event.target.value })} />
                </label>
                <label className="text-xs font-medium text-muted">
                  End
                  <input className="cv-input mt-1" value={manual.endTime} onChange={(event) => setManual({ ...manual, endTime: event.target.value })} />
                </label>
                <label className="text-xs font-medium text-muted">
                  Code
                  <input className="cv-input mt-1" value={manual.courseCode} onChange={(event) => setManual({ ...manual, courseCode: event.target.value })} />
                </label>
                <label className="text-xs font-medium text-muted sm:col-span-2">
                  Course
                  <input className="cv-input mt-1" value={manual.courseTitle} onChange={(event) => setManual({ ...manual, courseTitle: event.target.value })} required />
                </label>
                <label className="text-xs font-medium text-muted">
                  Venue
                  <input className="cv-input mt-1" value={manual.venue} onChange={(event) => setManual({ ...manual, venue: event.target.value })} />
                </label>
                <label className="text-xs font-medium text-muted">
                  Lecturer
                  <input className="cv-input mt-1" value={manual.lecturer} onChange={(event) => setManual({ ...manual, lecturer: event.target.value })} />
                </label>
                <div className="flex items-end gap-2 sm:col-span-6">
                  <button type="submit" className="cv-btn cv-btn-primary">
                    <Check size={15} />
                    Save class
                  </button>
                  <button type="button" className="cv-btn cv-btn-secondary" onClick={() => setManualOpen(false)}>
                    Cancel
                  </button>
                </div>
              </form>
            ) : null}

            <div className="mt-4 flex gap-2 overflow-x-auto pb-2 lg:hidden">
              {DAYS.map((day, index) => (
                <button
                  key={day}
                  type="button"
                  className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-medium ${selectedDay === index ? 'bg-accent text-white' : 'bg-surface-2 text-muted'}`}
                  onClick={() => setSelectedDay(index)}
                >
                  {day.slice(0, 3)}
                </button>
              ))}
            </div>

            <div className="mt-4 grid gap-3 lg:grid-cols-7">
              {DAYS.map((day, index) => (
                <div key={day} className={`${index === selectedDay ? 'block' : 'hidden'} lg:block`}>
                  <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">{day}</h3>
                  <div className="space-y-2">
                    {grouped[index].length === 0 ? (
                      <p className="rounded-lg border border-dashed border-line px-3 py-4 text-center text-xs text-faint">No classes</p>
                    ) : (
                      grouped[index].map((entry) => (
                        <article
                          key={entry.id}
                          className={`rounded-xl border p-3 ${entry.uncertain ? 'border-warn/40 bg-warn-soft/30' : 'border-line bg-surface'}`}
                        >
                          {editingId === entry.id ? (
                            <InlineEditor entry={entry} onSave={(patch) => void handleUpdate(entry, patch)} onCancel={() => setEditingId(null)} />
                          ) : (
                            <>
                              <p className="text-xs font-semibold text-accent-hover">
                                {entry.startTime} – {entry.endTime}
                              </p>
                              <p className="mt-1 text-sm font-semibold text-navy">{entry.courseTitle}</p>
                              {entry.courseCode ? <p className="text-xs text-muted">{entry.courseCode}</p> : null}
                              {entry.venue ? <p className="mt-1 text-xs text-muted">{entry.venue}</p> : null}
                              {entry.lecturer ? <p className="text-xs text-faint">{entry.lecturer}</p> : null}
                              <div className="mt-2 flex gap-2">
                                <button type="button" className="cv-btn cv-btn-ghost px-2 py-1 text-xs" onClick={() => setEditingId(entry.id)}>
                                  <Pencil size={12} />
                                  Edit
                                </button>
                                <button type="button" className="cv-btn cv-btn-danger px-2 py-1 text-xs" onClick={() => void handleDelete(entry.id)}>
                                  <Trash2 size={12} />
                                  Delete
                                </button>
                              </div>
                            </>
                          )}
                        </article>
                      ))
                    )}
                  </div>
                </div>
              ))}
            </div>
          </section>
        </>
      ) : null}
    </div>
  );

  async function submitFile(form: FormData) {
    setPhase('uploading');
    setError(null);
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 60000);
    let response: Response;
    try {
      response = await fetch('/api/my-timetable/extract', { method: 'POST', body: form, signal: controller.signal });
    } catch {
      window.clearTimeout(timeout);
      setPhase('failed');
      setError('Timetable processing took too long. Please try a smaller or clearer file.');
      return;
    }
    window.clearTimeout(timeout);
    const data = await response.json();
    if (!response.ok) {
      setPhase('failed');
      setError(data.error ?? 'Could not process this timetable.');
      return;
    }
    setUpload(data.upload);
    setReviewEntries(data.entries);
    setWarnings(data.warnings ?? []);
    setPhase('review');
  }

  function updateReviewEntry(index: number, patch: Partial<ExtractedTimetableEntry>) {
    setReviewEntries((current) => current.map((entry, itemIndex) => (itemIndex === index ? { ...entry, ...patch } : entry)));
  }
}

function sortEntries(a: PersonalTimetableEntry, b: PersonalTimetableEntry) {
  if (a.dayOfWeek !== b.dayOfWeek) return a.dayOfWeek - b.dayOfWeek;
  return a.startTime.localeCompare(b.startTime);
}

function InlineEditor({
  entry,
  onSave,
  onCancel,
}: {
  entry: PersonalTimetableEntry;
  onSave: (patch: Partial<PersonalTimetableEntry>) => void;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState({
    dayOfWeek: entry.dayOfWeek,
    startTime: entry.startTime,
    endTime: entry.endTime,
    courseTitle: entry.courseTitle,
    courseCode: entry.courseCode ?? '',
    venue: entry.venue ?? '',
    lecturer: entry.lecturer ?? '',
  });

  return (
    <div className="grid gap-2 sm:grid-cols-4">
      <select className="cv-input" value={draft.dayOfWeek} onChange={(event) => setDraft({ ...draft, dayOfWeek: Number(event.target.value) })}>
        {DAYS.map((day, index) => (
          <option key={day} value={index}>
            {day}
          </option>
        ))}
      </select>
      <input className="cv-input" value={draft.startTime} onChange={(event) => setDraft({ ...draft, startTime: event.target.value })} />
      <input className="cv-input" value={draft.endTime} onChange={(event) => setDraft({ ...draft, endTime: event.target.value })} />
      <input className="cv-input" value={draft.courseTitle} onChange={(event) => setDraft({ ...draft, courseTitle: event.target.value })} />
      <input className="cv-input" value={draft.courseCode} onChange={(event) => setDraft({ ...draft, courseCode: event.target.value })} placeholder="Code" />
      <input className="cv-input" value={draft.venue} onChange={(event) => setDraft({ ...draft, venue: event.target.value })} placeholder="Venue" />
      <input className="cv-input" value={draft.lecturer} onChange={(event) => setDraft({ ...draft, lecturer: event.target.value })} placeholder="Lecturer" />
      <div className="flex gap-2">
        <button type="button" className="cv-btn cv-btn-primary px-2 py-1 text-xs" onClick={() => onSave({ ...draft, courseCode: draft.courseCode || null, venue: draft.venue || null, lecturer: draft.lecturer || null })}>
          <Check size={12} />
          Save
        </button>
        <button type="button" className="cv-btn cv-btn-secondary px-2 py-1 text-xs" onClick={onCancel}>
          <X size={12} />
          Cancel
        </button>
      </div>
    </div>
  );
}