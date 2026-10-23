'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { FolderInput } from 'lucide-react';
import { apiPatch } from '@/lib/client';

/**
 * Re-file an existing material under a different topic folder.
 *
 * The server allows an administrator to re-file anything, and a course
 * representative to re-file their own uploads; this control is only rendered
 * when that holds. Leaving the box empty moves the material back into the
 * course's "Unfiled" folder.
 */
export function TopicEditor({
  materialId,
  currentTopic,
  courseTopics,
}: {
  materialId: string;
  currentTopic: string | null;
  courseTopics: string[];
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState(currentTopic ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const listId = `topic-options-${materialId}`;
  const suggestions = courseTopics.filter(
    (topic) => topic.toLowerCase() !== (currentTopic ?? '').toLowerCase(),
  );

  async function save() {
    setBusy(true);
    setError(null);
    const trimmed = value.trim();
    const result = await apiPatch(`/api/materials/${materialId}`, {
      topic: trimmed.length > 0 ? trimmed : null,
    });
    setBusy(false);

    if (!result.ok) {
      setError(result.error ?? 'Could not save the topic.');
      return;
    }
    setOpen(false);
    router.refresh();
  }

  if (!open) {
    return (
      <button
        type="button"
        className="cv-btn cv-btn-secondary px-2.5 py-1 text-xs"
        onClick={() => {
          setValue(currentTopic ?? '');
          setOpen(true);
        }}
      >
        <FolderInput size={14} />
        {currentTopic ? 'Change topic' : 'File in a folder'}
      </button>
    );
  }

  return (
    <div className="flex flex-col gap-2 rounded-lg border border-line bg-surface-2 p-3">
      <label className="cv-label text-xs" htmlFor={listId}>
        Topic folder
      </label>
      <input
        id={listId}
        name="topic"
        className="cv-input text-sm"
        value={value}
        onChange={(event) => setValue(event.target.value)}
        placeholder="e.g. Week 1 — leave empty to unfiled"
        maxLength={300}
        list={suggestions.length > 0 ? listId : undefined}
        autoComplete="off"
        autoFocus
      />
      {suggestions.length > 0 ? (
        <>
          <datalist id={listId}>
            {suggestions.map((topic) => (
              <option key={topic} value={topic} />
            ))}
          </datalist>
          <div className="flex flex-wrap gap-1.5">
            {suggestions.map((topic) => (
              <button
                key={topic}
                type="button"
                className="rounded-full border border-line bg-surface px-2.5 py-0.5 text-xs text-navy transition-colors hover:border-line-strong hover:text-accent"
                onClick={() => setValue(topic)}
              >
                {topic}
              </button>
            ))}
          </div>
        </>
      ) : null}
      <p className="text-xs text-faint">
        {value.trim().length === 0
          ? 'Empty moves this material to the course’s Unfiled folder.'
          : 'Material filed under the same topic — however it is spelled — shares one folder.'}
      </p>
      <div className="flex items-center gap-2">
        <button
          type="button"
          className="cv-btn cv-btn-primary px-2.5 py-1 text-xs"
          disabled={busy}
          onClick={save}
        >
          {busy ? 'Saving…' : 'Save topic'}
        </button>
        <button
          type="button"
          className="cv-btn cv-btn-ghost px-2.5 py-1 text-xs"
          disabled={busy}
          onClick={() => setOpen(false)}
        >
          Cancel
        </button>
      </div>
      {error ? <p className="text-xs text-danger">{error}</p> : null}
    </div>
  );
}
