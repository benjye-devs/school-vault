'use client';

import { useState, type FormEvent, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { Check, Pencil, Plus, Trash2, X } from 'lucide-react';
import type { PublishedTimetableEntry } from '@/lib/types';
import { WEEKDAY_NAMES } from '@/lib/timetable-next';
import { Notice } from '@/components/ui';

interface EntryDraft {
  dayOfWeek: string;
  startTime: string;
  endTime: string;
  courseTitle: string;
  courseCode: string;
  venue: string;
  lecturer: string;
}

function emptyDraft(dayOfWeek = 0): EntryDraft {
  return {
    dayOfWeek: String(dayOfWeek),
    startTime: '08:00',
    endTime: '09:00',
    courseTitle: '',
    courseCode: '',
    venue: '',
    lecturer: '',
  };
}

function toDraft(entry: PublishedTimetableEntry): EntryDraft {
  return {
    dayOfWeek: String(entry.dayOfWeek),
    startTime: entry.startTime,
    endTime: entry.endTime,
    courseTitle: entry.courseTitle,
    courseCode: entry.courseCode ?? '',
    venue: entry.venue ?? '',
    lecturer: entry.lecturer ?? '',
  };
}

function toPayload(draft: EntryDraft) {
  return {
    dayOfWeek: Number(draft.dayOfWeek),
    startTime: draft.startTime,
    endTime: draft.endTime,
    courseTitle: draft.courseTitle.trim(),
    courseCode: draft.courseCode.trim() || null,
    venue: draft.venue.trim() || null,
    lecturer: draft.lecturer.trim() || null,
  };
}

function sortEntries(a: PublishedTimetableEntry, b: PublishedTimetableEntry): number {
  return a.dayOfWeek - b.dayOfWeek || a.startTime.localeCompare(b.startTime);
}

function todayIndex(): number {
  const day = new Date().getDay();
  return day === 0 ? 6 : day - 1;
}

function DraftFields({
  draft,
  onChange,
  disabled,
}: {
  draft: EntryDraft;
  onChange: (patch: Partial<EntryDraft>) => void;
  disabled?: boolean;
}) {
  const label = 'block text-xs font-medium text-muted';
  const field = (text: string, control: ReactNode) => (
    <label className={label}>
      {text}
      {control}
    </label>
  );

  return (
    <div className="grid gap-3 sm:grid-cols-3 xl:grid-cols-6">
      {field(
        'Day',
        <select
          className="cv-input mt-1"
          value={draft.dayOfWeek}
          disabled={disabled}
          onChange={(event) => onChange({ dayOfWeek: event.target.value })}
        >
          {WEEKDAY_NAMES.map((day, index) => (
            <option key={day} value={index}>
              {day}
            </option>
          ))}
        </select>,
      )}
      {field(
        'Start time',
        <input
          type="time"
          className="cv-input mt-1"
          value={draft.startTime}
          disabled={disabled}
          onChange={(event) => onChange({ startTime: event.target.value })}
        />,
      )}
      {field(
        'End time',
        <input
          type="time"
          className="cv-input mt-1"
          value={draft.endTime}
          disabled={disabled}
          onChange={(event) => onChange({ endTime: event.target.value })}
        />,
      )}
      {field(
        'Course name *',
        <input
          className="cv-input mt-1"
          placeholder="e.g. Algorithms"
          value={draft.courseTitle}
          disabled={disabled}
          onChange={(event) => onChange({ courseTitle: event.target.value })}
        />,
      )}
      {field(
        'Course code',
        <input
          className="cv-input mt-1"
          placeholder="e.g. CS 101"
          value={draft.courseCode}
          disabled={disabled}
          onChange={(event) => onChange({ courseCode: event.target.value })}
        />,
      )}
      {field(
        'Venue',
        <input
          className="cv-input mt-1"
          placeholder="e.g. Room B12"
          value={draft.venue}
          disabled={disabled}
          onChange={(event) => onChange({ venue: event.target.value })}
        />,
      )}
      {field(
        'Lecturer',
        <input
          className="cv-input mt-1"
          placeholder="e.g. Dr. Mensah"
          value={draft.lecturer}
          disabled={disabled}
          onChange={(event) => onChange({ lecturer: event.target.value })}
        />,
      )}
    </div>
  );
}

/**
 * Rep/admin form for typing the official timetable in directly. Every
 * class added here is stored shared for the whole school, so it shows in
 * everyone's week view and dashboard "next class" right away — no file
 * upload or AI extraction involved.
 */
export function PublishedTimetableManager({
  initialEntries,
}: {
  initialEntries: PublishedTimetableEntry[];
}) {
  const router = useRouter();
  const [entries, setEntries] = useState(initialEntries);
  const [draft, setDraft] = useState<EntryDraft>(() => emptyDraft(todayIndex()));
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<EntryDraft | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleAdd(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const response = await fetch('/api/timetables/entries', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(toPayload(draft)),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        setError(data.error ?? 'Could not add the class.');
        return;
      }
      setEntries((current) =>
        [...current.filter((entry) => entry.id !== data.entry.id), data.entry].sort(sortEntries),
      );
      setDraft(emptyDraft(Number(draft.dayOfWeek)));
      router.refresh();
    } catch {
      setError('Could not add the class. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveEdit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editingId || !editDraft) return;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/timetables/entries/${editingId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(toPayload(editDraft)),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        setError(data.error ?? 'Could not save the changes.');
        return;
      }
      setEntries((current) =>
        current.map((entry) => (entry.id === data.entry.id ? data.entry : entry)).sort(sortEntries),
      );
      setEditingId(null);
      setEditDraft(null);
      router.refresh();
    } catch {
      setError('Could not save the changes. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete(entry: PublishedTimetableEntry) {
    if (!window.confirm(`Delete “${entry.courseTitle}”? It will be removed for everyone.`)) return;
    setError(null);
    try {
      const response = await fetch(`/api/timetables/entries/${entry.id}`, { method: 'DELETE' });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        setError(data.error ?? 'Could not delete the class.');
        return;
      }
      setEntries((current) => current.filter((item) => item.id !== entry.id));
      if (editingId === entry.id) {
        setEditingId(null);
        setEditDraft(null);
      }
      router.refresh();
    } catch {
      setError('Could not delete the class. Check your connection and try again.');
    }
  }

  return (
    <section className="cv-card space-y-5 p-5 sm:p-6" aria-label="Enter the official timetable">
      <div>
        <h2 className="font-display text-xl font-semibold text-navy">Enter the official timetable</h2>
        <p className="mt-1 max-w-2xl text-sm leading-6 text-muted">
          Type each class in here and it shows for <strong>everyone</strong> right away — in the
          week view and the dashboard “next class” card. No upload or reading from a file needed;
          you can edit or delete any class later.
        </p>
      </div>

      {error ? (
        <Notice tone="danger" title="Official timetable">
          {error}
        </Notice>
      ) : null}

      <form onSubmit={handleAdd} className="space-y-3">
        <h3 className="text-sm font-semibold text-navy">Add a class</h3>
        <DraftFields
          draft={draft}
          disabled={busy}
          onChange={(patch) => setDraft((current) => ({ ...current, ...patch }))}
        />
        <button
          type="submit"
          className="cv-btn cv-btn-primary"
          disabled={busy || !draft.courseTitle.trim()}
        >
          <Plus size={16} />
          {busy ? 'Adding…' : 'Add class for everyone'}
        </button>
      </form>

      {entries.length === 0 ? (
        <p className="text-sm text-muted">
          No classes yet. Add the first one above — for example, Monday 08:00–10:00, your course
          name, and the room.
        </p>
      ) : (
        <div className="space-y-4">
          {WEEKDAY_NAMES.map((day, dayIdx) => {
            const dayEntries = entries.filter((entry) => entry.dayOfWeek === dayIdx);
            if (dayEntries.length === 0) return null;
            return (
              <div key={day}>
                <h3 className="text-sm font-semibold text-navy">{day}</h3>
                <ul className="mt-2 space-y-2">
                  {dayEntries.map((entry) =>
                    editingId === entry.id && editDraft ? (
                      <li key={entry.id} className="rounded-xl border border-line bg-surface p-3">
                        <form onSubmit={handleSaveEdit} className="space-y-3">
                          <DraftFields
                            draft={editDraft}
                            disabled={busy}
                            onChange={(patch) =>
                              setEditDraft((current) =>
                                current ? { ...current, ...patch } : current,
                              )
                            }
                          />
                          <div className="flex gap-2">
                            <button
                              type="submit"
                              className="cv-btn cv-btn-primary px-2.5 py-1 text-xs"
                              disabled={busy || !editDraft.courseTitle.trim()}
                            >
                              <Check size={13} /> Save
                            </button>
                            <button
                              type="button"
                              className="cv-btn cv-btn-secondary px-2.5 py-1 text-xs"
                              onClick={() => {
                                setEditingId(null);
                                setEditDraft(null);
                              }}
                            >
                              <X size={13} /> Cancel
                            </button>
                          </div>
                        </form>
                      </li>
                    ) : (
                      <li
                        key={entry.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-surface px-3 py-2"
                      >
                        <span className="text-sm">
                          <span className="font-medium tabular-nums text-accent-hover">
                            {entry.startTime}–{entry.endTime}
                          </span>{' '}
                          <span className="font-medium text-navy">{entry.courseTitle}</span>
                          {entry.courseCode ? <span className="text-muted"> ({entry.courseCode})</span> : null}
                          {entry.venue || entry.lecturer ? (
                            <span className="block text-xs text-muted">
                              {[entry.venue, entry.lecturer].filter(Boolean).join(' · ')}
                            </span>
                          ) : null}
                          <span className="block text-xs text-faint">
                            {entry.source === 'manual' ? 'Entered by rep/admin' : 'Read from the document'}
                          </span>
                        </span>
                        <span className="flex gap-2">
                          <button
                            type="button"
                            className="cv-btn cv-btn-secondary px-2 py-1 text-xs"
                            onClick={() => {
                              setEditingId(entry.id);
                              setEditDraft(toDraft(entry));
                              setError(null);
                            }}
                          >
                            <Pencil size={13} /> Edit
                          </button>
                          <button
                            type="button"
                            className="cv-btn cv-btn-danger px-2 py-1 text-xs"
                            onClick={() => handleDelete(entry)}
                          >
                            <Trash2 size={13} /> Delete
                          </button>
                        </span>
                      </li>
                    ),
                  )}
                </ul>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
