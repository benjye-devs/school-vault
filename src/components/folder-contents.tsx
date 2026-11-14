'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  CheckSquare,
  Copy,
  Download,
  FileText,
  FolderInput,
  MoreVertical,
  Pencil,
  Trash2,
} from 'lucide-react';
import type { Material } from '@/lib/types';
import { apiPatch, apiPost } from '@/lib/client';
import { formatBytes, formatDate, fileTypeLabel } from '@/lib/format';
import { Badge, StatusBadge } from '@/components/ui';
import { Modal } from '@/components/modal';

type FileDialog =
  | { kind: 'rename'; materials: Material[] }
  | { kind: 'move'; materials: Material[] }
  | { kind: 'copy'; materials: Material[] }
  | { kind: 'delete'; materials: Material[] }
  | null;

function selectionLabel(materials: Material[]): string {
  if (materials.length === 1) return `“${materials[0].title}”`;
  return `${materials.length} files`;
}

/**
 * The administrator's file list for an open folder.
 *
 * Single files and multi-selections share the same dialogs, so a bulk move is
 * simply a move with more than one id. The destination is always shown in a
 * summary line above the confirm button before anything changes.
 */
export function FolderContents({
  materials,
  paths,
}: {
  materials: Material[];
  paths: string[];
}) {
  const router = useRouter();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [menu, setMenu] = useState<string | null>(null);
  const [dialog, setDialog] = useState<FileDialog>(null);

  const allSelected = materials.length > 0 && materials.every((item) => selected.has(item.id));

  function toggle(id: string) {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleAll() {
    setSelected(allSelected ? new Set() : new Set(materials.map((item) => item.id)));
  }

  function selectedMaterials(): Material[] {
    return materials.filter((item) => selected.has(item.id));
  }

  const closeDialog = () => setDialog(null);
  const finish = () => {
    setDialog(null);
    setSelected(new Set());
    router.refresh();
  };

  return (
    <>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-surface-2 px-3 py-2">
        <div className="flex items-center gap-2 text-sm">
          <button
            type="button"
            className="flex items-center gap-1.5 rounded-md px-1.5 py-1 text-xs font-medium text-navy hover:bg-surface"
            onClick={toggleAll}
          >
            <CheckSquare size={15} className={allSelected ? 'text-accent' : 'text-muted'} />
            {allSelected ? 'Clear selection' : 'Select all'}
          </button>
          <span className="text-xs text-muted">
            {selected.size > 0 ? `${selected.size} selected` : 'Select files to move, copy or delete'}
          </span>
        </div>

        {selected.size > 0 ? (
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              className="cv-btn cv-btn-secondary px-2.5 py-1 text-xs"
              onClick={() => setDialog({ kind: 'move', materials: selectedMaterials() })}
            >
              <FolderInput size={14} />
              Move
            </button>
            <button
              type="button"
              className="cv-btn cv-btn-secondary px-2.5 py-1 text-xs"
              onClick={() => setDialog({ kind: 'copy', materials: selectedMaterials() })}
            >
              <Copy size={14} />
              Copy
            </button>
            <button
              type="button"
              className="cv-btn cv-btn-ghost px-2.5 py-1 text-xs text-danger"
              onClick={() => setDialog({ kind: 'delete', materials: selectedMaterials() })}
            >
              <Trash2 size={14} />
              Delete
            </button>
          </div>
        ) : null}
      </div>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {materials.map((material) => {
          const menuOpen = menu === material.id;
          return (
            <article
              key={material.id}
              className={`cv-card relative flex flex-col gap-3 p-4 transition-colors ${
                selected.has(material.id) ? 'border-accent ring-1 ring-accent/30' : 'hover:border-line-strong'
              }`}
            >
              <div className="flex items-start gap-3">
                <input
                  type="checkbox"
                  className="mt-1"
                  checked={selected.has(material.id)}
                  onChange={() => toggle(material.id)}
                  aria-label={`Select ${material.title}`}
                />
                <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-surface-2 text-muted">
                  <FileText size={17} />
                </span>
                <div className="min-w-0 flex-1">
                  <Link
                    href={`/materials/${material.id}`}
                    className="block truncate text-[15px] font-medium text-navy hover:text-accent"
                  >
                    {material.title}
                  </Link>
                  <p className="mt-0.5 truncate text-xs text-muted">
                    {fileTypeLabel(material.fileType)} · {formatBytes(material.fileSize)} ·{' '}
                    {formatDate(material.createdAt)}
                  </p>
                </div>
                <button
                  type="button"
                  className="shrink-0 rounded-md p-1.5 text-faint hover:bg-surface-2 hover:text-navy"
                  aria-label={`Menu for ${material.title}`}
                  aria-expanded={menuOpen}
                  onClick={() => setMenu(menuOpen ? null : material.id)}
                >
                  <MoreVertical size={16} />
                </button>
              </div>

              <div className="mt-auto flex flex-wrap items-center gap-2 border-t border-line pt-3 text-xs text-faint">
                <Badge>{fileTypeLabel(material.fileType)}</Badge>
                {material.status !== 'approved' ? <StatusBadge status={material.status} /> : null}
                <a
                  href={`/api/materials/${material.id}/file?disposition=attachment`}
                  className="ml-auto rounded-md p-1 hover:bg-surface-2 hover:text-accent"
                  title="Download"
                >
                  <Download size={14} />
                  <span className="sr-only">Download {material.title}</span>
                </a>
              </div>

              {menuOpen ? (
                <>
                  <button
                    type="button"
                    className="fixed inset-0 z-20 cursor-default"
                    aria-label="Close menu"
                    onClick={() => setMenu(null)}
                  />
                  <div className="absolute right-2 top-12 z-30 w-44 overflow-hidden rounded-lg border border-line bg-surface py-1 shadow-lg">
                    <button
                      type="button"
                      className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-navy hover:bg-surface-2"
                      onClick={() => {
                        setMenu(null);
                        setDialog({ kind: 'rename', materials: [material] });
                      }}
                    >
                      <Pencil size={15} className="text-muted" />
                      Rename
                    </button>
                    <button
                      type="button"
                      className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-navy hover:bg-surface-2"
                      onClick={() => {
                        setMenu(null);
                        setDialog({ kind: 'move', materials: [material] });
                      }}
                    >
                      <FolderInput size={15} className="text-muted" />
                      Move to folder
                    </button>
                    <button
                      type="button"
                      className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-navy hover:bg-surface-2"
                      onClick={() => {
                        setMenu(null);
                        setDialog({ kind: 'copy', materials: [material] });
                      }}
                    >
                      <Copy size={15} className="text-muted" />
                      Copy to folder
                    </button>
                    <div className="my-1 border-t border-line" />
                    <button
                      type="button"
                      className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-danger hover:bg-danger-soft"
                      onClick={() => {
                        setMenu(null);
                        setDialog({ kind: 'delete', materials: [material] });
                      }}
                    >
                      <Trash2 size={15} />
                      Delete
                    </button>
                  </div>
                </>
              ) : null}
            </article>
          );
        })}
      </div>

      {dialog?.kind === 'rename' && dialog.materials[0] ? (
        <RenameFileDialog
          material={dialog.materials[0]}
          onClose={closeDialog}
          onDone={finish}
        />
      ) : null}

      {dialog?.kind === 'move' || dialog?.kind === 'copy' ? (
        <TransferFileDialog
          action={dialog.kind}
          materials={dialog.materials}
          paths={paths}
          onClose={closeDialog}
          onDone={finish}
        />
      ) : null}

      {dialog?.kind === 'delete' ? (
        <DeleteFileDialog
          materials={dialog.materials}
          onClose={closeDialog}
          onDone={finish}
        />
      ) : null}
    </>
  );
}

function RenameFileDialog({
  material,
  onClose,
  onDone,
}: {
  material: Material;
  onClose: () => void;
  onDone: () => void;
}) {
  const [title, setTitle] = useState(material.title);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    setBusy(true);
    setError(null);
    const result = await apiPatch(`/api/materials/${material.id}`, { title });
    setBusy(false);
    if (!result.ok) {
      setError(result.error ?? 'Could not rename the file.');
      return;
    }
    onDone();
  }

  return (
    <Modal
      title="Rename file"
      description="The stored file and its original filename are unchanged."
      onClose={onClose}
      footer={
        <>
          <button type="button" className="cv-btn cv-btn-ghost" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button
            type="button"
            className="cv-btn cv-btn-primary"
            onClick={submit}
            disabled={busy || !title.trim()}
          >
            {busy ? 'Saving…' : 'Rename file'}
          </button>
        </>
      }
    >
      <label className="cv-label" htmlFor="file-rename">
        File title
      </label>
      <input
        id="file-rename"
        className="cv-input"
        value={title}
        maxLength={300}
        autoFocus
        onChange={(event) => setTitle(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') void submit();
        }}
      />
      {error ? <p className="text-xs text-danger">{error}</p> : null}
    </Modal>
  );
}

function TransferFileDialog({
  action,
  materials,
  paths,
  onClose,
  onDone,
}: {
  action: 'move' | 'copy';
  materials: Material[];
  paths: string[];
  onClose: () => void;
  onDone: () => void;
}) {
  const [destination, setDestination] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const verb = action === 'move' ? 'Move' : 'Copy';
  const targetLabel = destination || 'Unfiled (top level)';

  async function submit() {
    setBusy(true);
    setError(null);
    const result = await apiPost('/api/materials/bulk', {
      action,
      materialIds: materials.map((material) => material.id),
      topic: destination || null,
    });
    setBusy(false);
    if (!result.ok) {
      setError(result.error ?? `Could not ${action} the selected files.`);
      return;
    }
    onDone();
  }

  return (
    <Modal
      title={`${verb} ${materials.length === 1 ? 'file' : 'files'}`}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="cv-btn cv-btn-ghost" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button
            type="button"
            className="cv-btn cv-btn-primary"
            onClick={submit}
            disabled={busy}
          >
            {busy ? 'Working…' : `${verb} to this folder`}
          </button>
        </>
      }
    >
      <div>
        <label className="cv-label" htmlFor={`file-${action}-destination`}>
          Destination folder
        </label>
        <select
          id={`file-${action}-destination`}
          className="cv-input"
          value={destination}
          onChange={(event) => setDestination(event.target.value)}
        >
          <option value="">Unfiled (top level)</option>
          {paths.map((path) => (
            <option key={path} value={path}>
              {path}
            </option>
          ))}
        </select>
      </div>

      <div className="rounded-lg border border-line bg-surface-2 px-3 py-2.5 text-sm">
        <p className="font-medium text-navy">
          {verb} {selectionLabel(materials)} to “{targetLabel}”
        </p>
        <p className="mt-0.5 text-xs text-muted">
          {action === 'copy'
            ? 'Each copy is a new pending submission with its own stored file; the originals are untouched.'
            : 'The files will no longer appear in their current folder.'}
        </p>
      </div>

      {error ? <p className="text-xs text-danger">{error}</p> : null}
    </Modal>
  );
}

function DeleteFileDialog({
  materials,
  onClose,
  onDone,
}: {
  materials: Material[];
  onClose: () => void;
  onDone: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    setBusy(true);
    setError(null);
    const result = await apiPost('/api/materials/bulk', {
      action: 'delete',
      materialIds: materials.map((material) => material.id),
    });
    setBusy(false);
    if (!result.ok) {
      setError(result.error ?? 'Could not delete the selected files.');
      return;
    }
    onDone();
  }

  return (
    <Modal
      title={`Delete ${materials.length === 1 ? 'file' : 'files'}?`}
      description="The stored copies are removed for everyone. This cannot be undone."
      onClose={onClose}
      footer={
        <>
          <button type="button" className="cv-btn cv-btn-ghost" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="button" className="cv-btn cv-btn-danger" onClick={submit} disabled={busy}>
            {busy ? 'Deleting…' : 'Delete permanently'}
          </button>
        </>
      }
    >
      <p className="text-sm text-muted">
        You are about to delete {selectionLabel(materials)}.
      </p>
      {error ? <p className="text-xs text-danger">{error}</p> : null}
    </Modal>
  );
}
