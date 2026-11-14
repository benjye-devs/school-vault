'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Copy,
  Folder,
  FolderInput,
  FolderOpen,
  Info,
  MoreVertical,
  Pencil,
  Trash2,
} from 'lucide-react';
import { apiDelete, apiPatch, apiPost } from '@/lib/client';
import { Modal } from '@/components/modal';

export interface FolderCard {
  /** `null` is the special Unfiled bucket, which has no editable details. */
  path: string | null;
  name: string;
  description: string | null;
  fileCount: number;
  subfolderCount: number;
  totalFileCount: number;
}

type DialogState =
  | { kind: 'rename'; folder: FolderCard }
  | { kind: 'details'; folder: FolderCard }
  | { kind: 'move'; folder: FolderCard }
  | { kind: 'copy'; folder: FolderCard }
  | { kind: 'delete'; folder: FolderCard }
  | null;

function folderHref(courseId: string, path: string | null): string {
  return `/courses/${courseId}?topic=${encodeURIComponent(path ?? '__unfiled__')}`;
}

function countLabel(value: number, one: string, many: string): string {
  return `${value} ${value === 1 ? one : many}`;
}

/**
 * The folder grid for one course (or one folder's subfolders).
 *
 * Every card carries the counts asked of it — files directly inside it and the
 * folders beneath it — plus a three-dot menu. Administrators get the full
 * manage menu; everyone else gets Open. The buttons only hide the interface;
 * the service layer and RLS enforce the same rules on the server.
 */
export function FolderGrid({
  courseId,
  folders,
  paths,
  canManage,
}: {
  courseId: string;
  folders: FolderCard[];
  /** Every folder path, used to fill the move/copy destination picker. */
  paths: string[];
  canManage: boolean;
}) {
  const router = useRouter();
  const [menu, setMenu] = useState<string | null>(null);
  const [dialog, setDialog] = useState<DialogState>(null);

  const closeDialog = () => setDialog(null);
  const finish = () => {
    setDialog(null);
    router.refresh();
  };

  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {folders.map((folder) => {
          const key = folder.path ?? '__unfiled__';
          const menuOpen = menu === key;
          const manageable = canManage && folder.path !== null;

          return (
            <div
              key={key}
              className="cv-card group relative flex items-start gap-3 p-4 transition-colors hover:border-line-strong"
            >
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-accent-soft text-accent">
                <Folder size={19} />
              </span>

              <div className="min-w-0 flex-1">
                <Link
                  href={folderHref(courseId, folder.path)}
                  className="block truncate font-medium text-navy hover:text-accent"
                >
                  {folder.name}
                </Link>
                <p className="mt-0.5 text-xs text-faint">
                  {countLabel(folder.fileCount, 'file', 'files')}
                  <span aria-hidden> · </span>
                  {countLabel(folder.subfolderCount, 'subfolder', 'subfolders')}
                </p>
                {folder.description ? (
                  <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-muted">
                    {folder.description}
                  </p>
                ) : null}
              </div>

              <div className="flex shrink-0 items-center gap-0.5">
                <Link
                  href={folderHref(courseId, folder.path)}
                  className="rounded-md p-1.5 text-faint hover:bg-surface-2 hover:text-accent"
                  title={`Open ${folder.name}`}
                >
                  <FolderOpen size={16} />
                  <span className="sr-only">Open {folder.name}</span>
                </Link>
                <button
                  type="button"
                  className="rounded-md p-1.5 text-faint hover:bg-surface-2 hover:text-navy"
                  aria-label={`Menu for ${folder.name}`}
                  aria-expanded={menuOpen}
                  onClick={() => setMenu(menuOpen ? null : key)}
                >
                  <MoreVertical size={16} />
                </button>
              </div>

              {menuOpen ? (
                <>
                  <button
                    type="button"
                    className="fixed inset-0 z-20 cursor-default"
                    aria-label="Close menu"
                    onClick={() => setMenu(null)}
                  />
                  <div className="absolute right-2 top-12 z-30 w-52 overflow-hidden rounded-lg border border-line bg-surface py-1 shadow-lg">
                    <Link
                      href={folderHref(courseId, folder.path)}
                      className="flex items-center gap-2 px-3 py-2 text-sm text-navy hover:bg-surface-2"
                      onClick={() => setMenu(null)}
                    >
                      <FolderOpen size={15} className="text-muted" />
                      Open
                    </Link>
                    {manageable ? (
                      <>
                        <button
                          type="button"
                          className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-navy hover:bg-surface-2"
                          onClick={() => {
                            setMenu(null);
                            setDialog({ kind: 'rename', folder });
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
                            setDialog({ kind: 'details', folder });
                          }}
                        >
                          <Info size={15} className="text-muted" />
                          Edit details
                        </button>
                        <button
                          type="button"
                          className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-navy hover:bg-surface-2"
                          onClick={() => {
                            setMenu(null);
                            setDialog({ kind: 'move', folder });
                          }}
                        >
                          <FolderInput size={15} className="text-muted" />
                          Move contents
                        </button>
                        <button
                          type="button"
                          className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-navy hover:bg-surface-2"
                          onClick={() => {
                            setMenu(null);
                            setDialog({ kind: 'copy', folder });
                          }}
                        >
                          <Copy size={15} className="text-muted" />
                          Copy contents
                        </button>
                        <div className="my-1 border-t border-line" />
                        <button
                          type="button"
                          className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-danger hover:bg-danger-soft"
                          onClick={() => {
                            setMenu(null);
                            setDialog({ kind: 'delete', folder });
                          }}
                        >
                          <Trash2 size={15} />
                          Delete
                        </button>
                      </>
                    ) : null}
                  </div>
                </>
              ) : null}
            </div>
          );
        })}
      </div>

      {dialog?.kind === 'rename' ? (
        <RenameFolderDialog
          courseId={courseId}
          folder={dialog.folder}
          onClose={closeDialog}
          onDone={finish}
        />
      ) : null}

      {dialog?.kind === 'details' ? (
        <DetailsFolderDialog
          courseId={courseId}
          folder={dialog.folder}
          onClose={closeDialog}
          onDone={finish}
        />
      ) : null}

      {dialog?.kind === 'move' || dialog?.kind === 'copy' ? (
        <TransferFolderDialog
          action={dialog.kind}
          courseId={courseId}
          folder={dialog.folder}
          paths={paths}
          onClose={closeDialog}
          onDone={finish}
        />
      ) : null}

      {dialog?.kind === 'delete' ? (
        <DeleteFolderDialog
          courseId={courseId}
          folder={dialog.folder}
          onClose={closeDialog}
          onDone={finish}
        />
      ) : null}
    </>
  );
}

function RenameFolderDialog({
  courseId,
  folder,
  onClose,
  onDone,
}: {
  courseId: string;
  folder: FolderCard;
  onClose: () => void;
  onDone: () => void;
}) {
  const [name, setName] = useState(folder.name);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    if (!folder.path) return;
    setBusy(true);
    setError(null);
    const result = await apiPatch('/api/folders', { courseId, path: folder.path, name });
    setBusy(false);
    if (!result.ok) {
      setError(result.error ?? 'Could not rename the folder.');
      return;
    }
    onDone();
  }

  return (
    <Modal
      title="Rename folder"
      description="Subfolders travel with the folder; files keep their details."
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
            disabled={busy || !name.trim()}
          >
            {busy ? 'Renaming…' : 'Rename folder'}
          </button>
        </>
      }
    >
      <label className="cv-label" htmlFor="folder-rename">
        Folder name
      </label>
      <input
        id="folder-rename"
        className="cv-input"
        value={name}
        maxLength={120}
        autoFocus
        onChange={(event) => setName(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') void submit();
        }}
      />
      {error ? <p className="text-xs text-danger">{error}</p> : null}
    </Modal>
  );
}

function DetailsFolderDialog({
  courseId,
  folder,
  onClose,
  onDone,
}: {
  courseId: string;
  folder: FolderCard;
  onClose: () => void;
  onDone: () => void;
}) {
  const [name, setName] = useState(folder.name);
  const [description, setDescription] = useState(folder.description ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    if (!folder.path) return;
    setBusy(true);
    setError(null);
    const result = await apiPatch('/api/folders', {
      courseId,
      path: folder.path,
      name,
      description: description.trim() || null,
    });
    setBusy(false);
    if (!result.ok) {
      setError(result.error ?? 'Could not save the folder details.');
      return;
    }
    onDone();
  }

  return (
    <Modal
      title="Edit folder details"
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
            disabled={busy || !name.trim()}
          >
            {busy ? 'Saving…' : 'Save details'}
          </button>
        </>
      }
    >
      <div>
        <label className="cv-label" htmlFor="folder-details-name">
          Folder name
        </label>
        <input
          id="folder-details-name"
          className="cv-input"
          value={name}
          maxLength={120}
          onChange={(event) => setName(event.target.value)}
        />
      </div>
      <div>
        <label className="cv-label" htmlFor="folder-details-description">
          Description <span className="font-normal text-faint">(optional)</span>
        </label>
        <textarea
          id="folder-details-description"
          className="cv-input min-h-24 resize-y"
          value={description}
          maxLength={5000}
          placeholder="What belongs in this folder?"
          onChange={(event) => setDescription(event.target.value)}
        />
        <p className="mt-1 text-xs text-faint">
          Shown under the folder name. Students only ever see folders containing material they can
          see.
        </p>
      </div>
      {error ? <p className="text-xs text-danger">{error}</p> : null}
    </Modal>
  );
}

function TransferFolderDialog({
  action,
  courseId,
  folder,
  paths,
  onClose,
  onDone,
}: {
  action: 'move' | 'copy';
  courseId: string;
  folder: FolderCard;
  paths: string[];
  onClose: () => void;
  onDone: () => void;
}) {
  const current = (folder.path ?? '').toLowerCase();
  const destinations = paths.filter((path) => {
    const key = path.toLowerCase();
    return key !== current && !key.startsWith(`${current}/`);
  });
  const [destination, setDestination] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    if (!folder.path) return;
    setBusy(true);
    setError(null);
    const result = await apiPost('/api/folders/contents', {
      action,
      courseId,
      path: folder.path,
      destination: destination || null,
    });
    setBusy(false);
    if (!result.ok) {
      setError(result.error ?? `Could not ${action} the folder contents.`);
      return;
    }
    onDone();
  }

  const targetLabel = destination || 'Unfiled (top level)';
  const verb = action === 'move' ? 'Move' : 'Copy';

  return (
    <Modal
      title={`${verb} folder contents`}
      description={`Everything in “${folder.name}”, including its subfolders, ${
        action === 'move' ? 'will be moved' : 'will be copied'
      } to the folder you choose.`}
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
            {busy ? 'Working…' : `${verb} ${countLabel(folder.totalFileCount, 'file', 'files')}`}
          </button>
        </>
      }
    >
      <div>
        <label className="cv-label" htmlFor={`folder-${action}-destination`}>
          Destination folder
        </label>
        <select
          id={`folder-${action}-destination`}
          className="cv-input"
          value={destination}
          onChange={(event) => setDestination(event.target.value)}
        >
          <option value="">Unfiled (top level)</option>
          {destinations.map((path) => (
            <option key={path} value={path}>
              {path}
            </option>
          ))}
        </select>
      </div>

      <div className="rounded-lg border border-line bg-surface-2 px-3 py-2.5 text-sm">
        <p className="font-medium text-navy">
          {verb} {countLabel(folder.totalFileCount, 'file', 'files')} to “{targetLabel}”
        </p>
        <p className="mt-0.5 text-xs text-muted">
          {action === 'copy'
            ? 'Copies start as pending submissions and keep the original files untouched.'
            : 'The original folder will be empty afterwards.'}
        </p>
      </div>

      {error ? <p className="text-xs text-danger">{error}</p> : null}
    </Modal>
  );
}

function DeleteFolderDialog({
  courseId,
  folder,
  onClose,
  onDone,
}: {
  courseId: string;
  folder: FolderCard;
  onClose: () => void;
  onDone: () => void;
}) {
  const [strategy, setStrategy] = useState<'unfile' | 'delete'>('unfile');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    if (!folder.path) return;
    setBusy(true);
    setError(null);
    const result = await apiDelete('/api/folders', {
      courseId,
      path: folder.path,
      strategy,
    });
    setBusy(false);
    if (!result.ok) {
      setError(result.error ?? 'Could not delete the folder.');
      return;
    }
    onDone();
  }

  return (
    <Modal
      title={`Delete “${folder.name}”?`}
      description="Choose what happens to the files inside it."
      onClose={onClose}
      footer={
        <>
          <button type="button" className="cv-btn cv-btn-ghost" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button
            type="button"
            className={strategy === 'delete' ? 'cv-btn cv-btn-danger' : 'cv-btn cv-btn-primary'}
            onClick={submit}
            disabled={busy}
          >
            {busy ? 'Deleting…' : strategy === 'delete' ? 'Delete folder and files' : 'Delete folder'}
          </button>
        </>
      }
    >
      <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-line p-3 text-sm">
        <input
          type="radio"
          name="delete-strategy"
          className="mt-0.5"
          checked={strategy === 'unfile'}
          onChange={() => setStrategy('unfile')}
        />
        <span>
          <span className="block font-medium text-navy">Keep the files</span>
          <span className="text-xs text-muted">
            Direct files move to the parent folder or Unfiled. Subfolders are lifted to the same
            parent.
          </span>
        </span>
      </label>
      <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-line p-3 text-sm">
        <input
          type="radio"
          name="delete-strategy"
          className="mt-0.5"
          checked={strategy === 'delete'}
          onChange={() => setStrategy('delete')}
        />
        <span>
          <span className="block font-medium text-danger">Delete the files too</span>
          <span className="text-xs text-muted">
            {countLabel(folder.totalFileCount, 'file', 'files')} will be permanently removed for
            everyone, including the stored copies. This cannot be undone.
          </span>
        </span>
      </label>
      {error ? <p className="text-xs text-danger">{error}</p> : null}
    </Modal>
  );
}
