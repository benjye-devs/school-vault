'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { apiDelete } from '@/lib/client';
import { Paperclip, Upload } from 'lucide-react';
import {
  readPayload,
  shouldUploadDirectly,
  uploadDirectly,
  uploadError,
} from '@/lib/direct-upload';

/** Attach a reference file to an assignment. Managers only. */
export function AttachmentUploader({ assignmentId }: { assignmentId: string }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const file = form.get('file');
    if (!(file instanceof File) || file.size === 0) {
      setError('Choose a file to attach.');
      return;
    }

    setBusy(true);
    setError(null);
    try {
      let uploaded = false;

      if (shouldUploadDirectly(file)) {
        const outcome = await uploadDirectly({
          file,
          prepareUrl: `/api/assignments/${assignmentId}/attachments/upload-url`,
          prepareBody: { filename: file.name, size: file.size, type: file.type || null },
          finalizeUrl: `/api/assignments/${assignmentId}/attachments/finalize`,
          idField: 'attachmentId',
          finalizeBody: (attachmentId) => ({
            attachmentId,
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
        const response = await fetch(`/api/assignments/${assignmentId}/attachments`, {
          method: 'POST',
          body: form,
        });
        const payload = await readPayload(response);
        if (!response.ok) {
          setError(uploadError(response, payload, 'Could not attach that file.'));
          return;
        }
      }

      formElement.reset();
      router.refresh();
    } catch {
      setError('Could not attach that file.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-2">
      <label className="cv-label text-xs" htmlFor={`attachment-${assignmentId}`}>
        Add a reference file
      </label>
      <input
        id={`attachment-${assignmentId}`}
        name="file"
        type="file"
        className="cv-input py-1.5 text-sm"
        accept=".pdf,.ppt,.pptx,.doc,.docx,.jpg,.jpeg,.png,.xlsx"
      />
      <button type="submit" className="cv-btn cv-btn-secondary self-start" disabled={busy}>
        <Upload size={15} />
        {busy ? 'Attaching…' : 'Attach file'}
      </button>
      <p className="text-xs text-faint">
        <Paperclip size={12} className="mr-1 inline" />
        Students can open and download these files. They cannot upload anything.
      </p>
      {error ? <p className="text-xs text-danger">{error}</p> : null}
    </form>
  );
}

/** Remove one attachment. Managers only. */
export function AttachmentDeleteButton({
  assignmentId,
  attachmentId,
}: {
  assignmentId: string;
  attachmentId: string;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function remove() {
    if (!window.confirm('Remove this attachment permanently?')) return;
    setBusy(true);
    setError(null);
    const result = await apiDelete(`/api/assignments/${assignmentId}/attachments/${attachmentId}`);
    setBusy(false);
    if (!result.ok) {
      setError(result.error ?? 'Could not remove that attachment.');
      return;
    }
    router.refresh();
  }

  return (
    <span className="inline-flex flex-col items-end">
      <button
        type="button"
        className="text-xs text-danger hover:underline"
        disabled={busy}
        onClick={remove}
      >
        {busy ? 'Removing…' : 'Remove'}
      </button>
      {error ? <span className="text-xs text-danger">{error}</span> : null}
    </span>
  );
}
