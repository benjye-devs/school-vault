'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { RefreshCw, ShieldAlert, Timer } from 'lucide-react';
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
  const [, setTick] = useState(0);
  const [regenerateState, setRegenerateState] = useState<RegenerateState>({
    generating: false,
    error: null,
  });
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const clearTimer = useCallback(() => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return clearTimer;
  }, [clearTimer]);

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

  const remainingSeconds = useCallback((): number => {
    if (!expiresAt) return 0;
    return Math.max(0, Math.ceil((Date.parse(expiresAt) - Date.now()) / 1000));
  }, [expiresAt]);

  useEffect(() => {
    if (!token || sessionStatus === 'finalized') {
      clearTimer();
      return;
    }
    timerRef.current = setInterval(() => {
      if (remainingSeconds() <= 0) {
        clearTimer();
        setToken(null);
        setExpiresAt(null);
      } else {
        setTick((tick) => tick + 1);
      }
    }, 1000);
    return clearTimer;
  }, [token, expiresAt, sessionStatus, clearTimer, remainingSeconds]);

  const generateToken = async () => {
    setRegenerateState({ generating: true, error: null });
    try {
      const response = await fetch(`/api/attendance/sessions/${sessionId}/qr`, {
        method: 'POST',
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Failed to generate QR code.');
      setToken(data.token);
      setExpiresAt(data.expiresAt);
    } catch (err) {
      setRegenerateState((prev) => ({
        ...prev,
        generating: false,
        error: err instanceof Error ? err.message : 'Failed to generate QR code.',
      }));
    } finally {
      setRegenerateState((prev) => ({ ...prev, generating: false }));
    }
  };

  if (sessionStatus === 'finalized') {
    return (
      <div className="rounded-lg border border-line bg-surface-2 p-4 text-center">
        <ShieldAlert size={24} className="mx-auto text-muted" />
        <p className="mt-2 text-xs font-medium text-muted">
          Session finalized — QR code is no longer valid.
        </p>
      </div>
    );
  }

  const remaining = remainingSeconds();
  const expired = remaining <= 0;

  return (
    <div className="space-y-3">
      {regenerateState.error ? (
        <Notice tone="danger">{regenerateState.error}</Notice>
      ) : null}

      <div className="rounded-lg border border-line bg-surface p-5 text-center">
        <div className="flex items-start gap-2 text-xs font-semibold uppercase tracking-wider text-muted">
          <Timer size={14} className="shrink-0" />
          <span>QR Code Attendance</span>
        </div>

        {!token || expired ? (
          <div className="mt-6 space-y-3">
            <p className="text-sm text-muted">
              {expired
                ? 'QR code has expired.'
                : 'No active QR code. Generate one to let students scan and check in.'}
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
                Generating…
              </button>
            ) : null}
          </div>
        ) : (
          <div className="mt-6 space-y-4">
            <div className="flex items-center justify-between">
              <p className="text-sm font-medium text-navy">Scan to check in</p>
              <span className={`text-xs font-mono font-bold ${expired ? 'text-danger' : 'text-navy'}`}>
                {remaining}s remaining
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
                    Rendering QR code…
                  </div>
                )}
              </div>
            </div>

            <div className="flex flex-col sm:flex-row gap-2 items-center justify-center">
              <p className="text-xs text-muted">
                Token expires in <span className="font-mono font-semibold">{remaining}s</span>.
              </p>
              {canEdit && !regenerateState.generating && remaining <= 10 ? (
                <button
                  type="button"
                  onClick={generateToken}
                  className="cv-btn cv-btn-outline text-xs"
                >
                  <RefreshCw size={14} /> Refresh
                </button>
              ) : null}
            </div>
          </div>
        )}
      </div>

      {token && !expired && canEdit ? (
        <Notice tone="info">
          Share this screen with students. They scan the QR code and verify their location
          before attendance is recorded. The code expires after 30 seconds; generate a new
          one when the countdown reaches zero.
        </Notice>
      ) : null}
    </div>
  );
}
