'use client';

import { useEffect, useState } from 'react';
import { QrCode, RefreshCw, ShieldAlert } from 'lucide-react';
import QRCode from 'qrcode';
import { Notice } from '@/components/ui';

interface QRCodeDisplayProps {
  sessionId: string;
  sessionStatus: 'draft' | 'finalized';
  initialToken: string | null;
  initialExpiresAt: string | null;
  canEdit: boolean;
}

interface RegenerateState {
  generating: boolean;
  error: string | null;
}

function formatSessionWindow(value: string | null): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleString();
}

export function QRCodeDisplay({
  sessionId,
  sessionStatus,
  initialToken,
  initialExpiresAt,
  canEdit,
}: QRCodeDisplayProps) {
  const [token, setToken] = useState<string | null>(initialToken);
  const [expiresAt, setExpiresAt] = useState<string | null>(initialExpiresAt);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [regenerateState, setRegenerateState] = useState<RegenerateState>({
    generating: false,
    error: null,
  });

  useEffect(() => {
    let cancelled = false;
    if (!token || sessionStatus === 'finalized') {
      setQrDataUrl(null);
      return () => {
        cancelled = true;
      };
    }

    void QRCode.toDataURL(token, {
      errorCorrectionLevel: 'M',
      margin: 1,
      width: 240,
      color: { dark: '#0f172a', light: '#ffffff' },
    })
      .then((dataUrl) => {
        if (!cancelled) setQrDataUrl(dataUrl);
      })
      .catch(() => {
        if (!cancelled) setQrDataUrl(null);
      });

    return () => {
      cancelled = true;
    };
  }, [token, sessionStatus]);

  const generateToken = async () => {
    setRegenerateState({ generating: true, error: null });
    try {
      const response = await fetch(`/api/attendance/sessions/${sessionId}/qr`, {
        method: 'POST',
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(
          typeof data.error === 'string' && data.error
            ? data.error
            : 'Failed to generate QR code.',
        );
      }
      setToken(typeof data.token === 'string' ? data.token : null);
      setExpiresAt(typeof data.expiresAt === 'string' ? data.expiresAt : null);
    } catch (err) {
      setRegenerateState({
        generating: false,
        error: err instanceof Error ? err.message : 'Failed to generate QR code.',
      });
      return;
    }
    setRegenerateState({ generating: false, error: null });
  };

  if (sessionStatus === 'finalized') {
    return (
      <div className="rounded-lg border border-line bg-surface-2 p-4 text-center">
        <ShieldAlert size={24} className="mx-auto text-muted" />
        <p className="mt-2 text-xs font-medium text-muted">
          Session finalized - QR code is no longer valid.
        </p>
      </div>
    );
  }

  const sessionWindowLabel = formatSessionWindow(expiresAt);

  return (
    <div className="space-y-3">
      {regenerateState.error ? (
        <Notice tone="danger">{regenerateState.error}</Notice>
      ) : null}

      <div className="rounded-lg border border-line bg-surface p-5 text-center">
        <div className="flex items-start gap-2 text-xs font-semibold uppercase tracking-wider text-muted">
          <QrCode size={14} className="shrink-0" />
          <span>QR Code Attendance</span>
        </div>

        {!token ? (
          <div className="mt-6 space-y-3">
            <p className="text-sm text-muted">
              No QR code shown. Generate one to let students scan and check in while this
              attendance session is open.
            </p>
            {canEdit && !regenerateState.generating ? (
              <button
                type="button"
                onClick={generateToken}
                className="cv-btn cv-btn-primary"
              >
                <RefreshCw size={16} /> Generate QR Code
              </button>
            ) : canEdit ? (
              <button
                type="button"
                disabled
                className="cv-btn cv-btn-primary opacity-60 cursor-not-allowed"
              >
                Generating...
              </button>
            ) : null}
          </div>
        ) : (
          <div className="mt-6 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <p className="text-sm font-medium text-navy">Scan to check in</p>
              <span className="text-xs font-semibold text-green-700">
                Valid while attendance is open
              </span>
            </div>

            <div className="flex justify-center">
              <div className="inline-block">
                {qrDataUrl ? (
                  <img
                    alt="Attendance QR code"
                    className="rounded border border-line bg-white p-2 shadow-sm"
                    decoding="async"
                    height={240}
                    loading="eager"
                    src={qrDataUrl}
                    width={240}
                  />
                ) : (
                  <div
                    className="flex h-[240px] w-[240px] items-center justify-center rounded border border-line bg-surface-2 text-xs text-muted"
                    role="status"
                  >
                    Rendering QR code...
                  </div>
                )}
              </div>
            </div>

            <div className="flex flex-col sm:flex-row gap-2 items-center justify-center">
              <p className="text-xs text-muted">
                {sessionWindowLabel
                  ? `Valid until the attendance check-in window closes (${sessionWindowLabel}).`
                  : 'Valid until the attendance session is closed.'}
              </p>
              {canEdit && !regenerateState.generating ? (
                <button
                  type="button"
                  onClick={generateToken}
                  className="cv-btn cv-btn-outline text-xs"
                >
                  <RefreshCw size={14} /> New QR
                </button>
              ) : null}
            </div>
          </div>
        )}
      </div>

      {token && canEdit ? (
        <Notice tone="info">
          Share this screen with students while attendance is open. Students scan the QR
          code and verify their location before attendance is recorded. The QR becomes
          invalid when the attendance session is closed, revoked, or finalized.
        </Notice>
      ) : null}
    </div>
  );
}
