'use client';

import { useEffect, useState } from 'react';
import { Download, X } from 'lucide-react';

/**
 * The event Chromium fires when a site meets the installability criteria. It is
 * not part of the DOM typings, so only the two members used here are declared.
 */
interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

const DISMISS_KEY = 'classvault:install-prompt-dismissed';

/** A small banner that offers Android/Chromium users the home-screen install. */
export function InstallPrompt() {
  const [prompt, setPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (window.matchMedia('(display-mode: standalone)').matches) return;
    try {
      if (window.localStorage.getItem(DISMISS_KEY) === '1') return;
    } catch {
      // Private mode can refuse storage; showing the prompt is still harmless.
    }

    function capture(event: Event) {
      // Keep the browser's own mini-infobar out of the way; this banner owns it.
      event.preventDefault();
      setPrompt(event as BeforeInstallPromptEvent);
    }

    function installed() {
      setPrompt(null);
    }

    window.addEventListener('beforeinstallprompt', capture);
    window.addEventListener('appinstalled', installed);
    return () => {
      window.removeEventListener('beforeinstallprompt', capture);
      window.removeEventListener('appinstalled', installed);
    };
  }, []);

  if (!prompt) return null;

  async function install() {
    if (!prompt) return;
    setBusy(true);
    try {
      await prompt.prompt();
      const choice = await prompt.userChoice;
      if (choice.outcome === 'accepted') {
        setPrompt(null);
      } else {
        dismiss();
      }
    } finally {
      setBusy(false);
    }
  }

  function dismiss() {
    try {
      window.localStorage.setItem(DISMISS_KEY, '1');
    } catch {
      // Ignore storage failures; dismissing for this visit is enough.
    }
    setPrompt(null);
  }

  return (
    <div
      role="region"
      aria-label="Install ClassVault"
      className="fixed inset-x-3 bottom-[max(5.25rem,calc(env(safe-area-inset-bottom)+4.25rem))] z-30 mx-auto flex max-w-md items-center gap-3 rounded-[10px] border border-line bg-canvas p-3 shadow-lg sm:right-4 sm:left-auto lg:bottom-[max(0.75rem,env(safe-area-inset-bottom))]"
    >
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-navy text-white">
        <Download size={18} aria-hidden="true" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-navy">Install ClassVault</p>
        <p className="text-xs text-muted">Add it to your home screen for one-tap access.</p>
      </div>
      <button
        type="button"
        onClick={install}
        disabled={busy}
        className="cv-btn cv-btn-primary shrink-0 px-3 py-1.5 text-sm"
      >
        {busy ? 'Installing…' : 'Install'}
      </button>
      <button
        type="button"
        onClick={dismiss}
        className="cv-btn cv-btn-ghost shrink-0 px-1.5 py-1.5"
        aria-label="Dismiss install prompt"
      >
        <X size={16} aria-hidden="true" />
      </button>
    </div>
  );
}
