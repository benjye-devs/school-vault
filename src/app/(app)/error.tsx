'use client';

import { useEffect } from 'react';
import { AlertTriangle } from 'lucide-react';
import { Notice } from '@/components/ui';

/**
 * Route-level fallback for unexpected errors. Next.js 16 passes `retry`, which
 * re-renders the segment without a full browser reload.
 */
export default function AppError({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    console.error('[classvault] route error:', error);
  }, [error]);

  return (
    <div className="mx-auto max-w-2xl py-10">
      <Notice tone="danger" title="We couldn’t load this view">
        <div className="space-y-3">
          <p className="flex items-start gap-2">
            <AlertTriangle size={16} className="mt-0.5 shrink-0" />
            <span>
              Something went wrong while reading your ClassVault data. Your changes, if any,
              have not been lost.
            </span>
          </p>
          <button type="button" onClick={retry} className="cv-btn cv-btn-secondary">
            Try again
          </button>
        </div>
      </Notice>
    </div>
  );
}
