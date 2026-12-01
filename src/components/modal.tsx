'use client';

import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { AlertTriangle, X } from 'lucide-react';

/**
 * A small accessible dialog used by confirmations and management menus.
 *
 * It closes on Escape or a click outside the panel, locks background scroll,
 * traps Tab focus inside the panel and restores focus to the trigger when it
 * unmounts. The caller owns the open state and the action buttons, so the same
 * shell serves create, edit, move/copy and delete workflows.
 */
export function Modal({
  title,
  description,
  onClose,
  children,
  footer,
}: {
  title: string;
  description?: ReactNode;
  onClose: () => void;
  children?: ReactNode;
  footer?: ReactNode;
}) {
  const titleId = useId();
  const descriptionId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    const previouslyFocused = document.activeElement as HTMLElement | null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const panel = panelRef.current;
    const focusableSelector = [
      '[autofocus]',
      'a[href]',
      'button:not([disabled]):not([data-modal-backdrop])',
      'input:not([disabled]):not([type="hidden"])',
      'select:not([disabled])',
      'textarea:not([disabled])',
      '[tabindex]:not([tabindex="-1"])',
    ].join(', ');

    const first = panel?.querySelector<HTMLElement>(focusableSelector);
    (first ?? panel)?.focus();

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key !== 'Tab' || !panel) return;

      const elements = Array.from(panel.querySelectorAll<HTMLElement>(focusableSelector)).filter(
        (element) => element.getClientRects().length > 0,
      );
      if (elements.length === 0) return;

      const firstElement = elements[0];
      const lastElement = elements[elements.length - 1];
      if (event.shiftKey && document.activeElement === firstElement) {
        event.preventDefault();
        lastElement.focus();
      } else if (!event.shiftKey && document.activeElement === lastElement) {
        event.preventDefault();
        firstElement.focus();
      }
    }

    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previousOverflow;
      previouslyFocused?.focus?.();
    };
  }, []);

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-navy/40 p-3 backdrop-blur-[2px] sm:items-center sm:p-6">
      <button
        type="button"
        data-modal-backdrop
        aria-label="Close dialog"
        className="absolute inset-0 cursor-default"
        onClick={() => onCloseRef.current()}
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descriptionId : undefined}
        tabIndex={-1}
        className="relative z-10 max-h-[calc(100dvh-1.5rem)] w-full max-w-lg overflow-y-auto rounded-2xl border border-line bg-surface p-5 shadow-xl sm:max-h-[calc(100dvh-3rem)] sm:p-6"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 id={titleId} className="text-lg font-semibold tracking-tight text-navy">
              {title}
            </h2>
            {description ? (
              <div id={descriptionId} className="mt-0.5 text-sm text-muted">
                {description}
              </div>
            ) : null}
          </div>
          <button
            type="button"
            className="shrink-0 rounded-md p-1.5 text-muted hover:bg-surface-2 hover:text-navy"
            onClick={onClose}
            aria-label="Close dialog"
          >
            <X size={17} />
          </button>
        </div>
        {children ? <div className="mt-4 space-y-3">{children}</div> : null}
        {footer ? <div className="mt-5 flex flex-wrap justify-end gap-2">{footer}</div> : null}
      </div>
    </div>
  );
}

/** Accessible replacement for browser-native prompt() dialogs. */
export function PromptDialog({
  title,
  description,
  label,
  initialValue = '',
  placeholder,
  confirmLabel = 'Save',
  cancelLabel = 'Cancel',
  busy = false,
  allowEmpty = false,
  error,
  onConfirm,
  onClose,
}: {
  title: string;
  description?: ReactNode;
  label: string;
  initialValue?: string;
  placeholder?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  busy?: boolean;
  allowEmpty?: boolean;
  error?: ReactNode;
  onConfirm: (value: string) => void;
  onClose: () => void;
}) {
  const inputId = useId();
  const [value, setValue] = useState(initialValue);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!allowEmpty && !value.trim()) return;
    onConfirm(value);
  }

  return (
    <Modal title={title} description={description} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        {error ? (
          <p role="alert" className="rounded-lg border border-danger/20 bg-danger-soft px-3 py-2 text-sm text-danger">
            {error}
          </p>
        ) : null}
        <div>
          <label className="cv-label" htmlFor={inputId}>
            {label}
          </label>
          <input
            id={inputId}
            autoFocus
            className="cv-input"
            value={value}
            onChange={(event) => setValue(event.target.value)}
            placeholder={placeholder}
            disabled={busy}
          />
        </div>
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className="cv-btn cv-btn-secondary" onClick={onClose} disabled={busy}>
            {cancelLabel}
          </button>
          <button
            type="submit"
            className="cv-btn cv-btn-primary"
            disabled={busy || (!allowEmpty && !value.trim())}
          >
            {busy ? 'Saving…' : confirmLabel}
          </button>
        </div>
      </form>
    </Modal>
  );
}

/**
 * Shared confirmation dialog for destructive or irreversible actions.
 * Replaces browser-native confirm() prompts so feedback stays consistent.
 */
export function ConfirmDialog({
  title,
  description,
  message,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  tone = 'danger',
  busy = false,
  error,
  onConfirm,
  onClose,
}: {
  title: string;
  description?: ReactNode;
  message?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'danger' | 'primary';
  busy?: boolean;
  error?: ReactNode;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <Modal
      title={title}
      description={description}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="cv-btn cv-btn-secondary" onClick={onClose} disabled={busy}>
            {cancelLabel}
          </button>
          <button
            type="button"
            className={`cv-btn ${tone === 'danger' ? 'cv-btn-danger' : 'cv-btn-primary'}`}
            onClick={onConfirm}
            disabled={busy}
          >
            {busy ? 'Working…' : confirmLabel}
          </button>
        </>
      }
    >
      <div className="flex gap-3 rounded-xl border border-line bg-surface-2/40 p-3 text-sm text-muted">
        <AlertTriangle
          size={18}
          className={`mt-0.5 shrink-0 ${tone === 'danger' ? 'text-danger' : 'text-accent'}`}
          aria-hidden
        />
        <div className="min-w-0 leading-6">{message}</div>
      </div>
      {error ? (
        <p role="alert" className="rounded-lg border border-danger/20 bg-danger-soft px-3 py-2 text-sm text-danger">
          {error}
        </p>
      ) : null}
    </Modal>
  );
}
