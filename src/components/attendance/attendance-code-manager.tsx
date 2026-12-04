'use client';

import { useEffect, useMemo, useState } from 'react';
import { Check, Copy, Flag, KeyRound, RefreshCw, ShieldCheck, ShieldOff } from 'lucide-react';
import type { AttendanceRecord, AttendanceSessionStatus } from '@/lib/types';
import type { AttendanceCodeStatus } from '@/server/services/attendance-codes';
import { announceAttendanceChange } from '@/lib/client';
import { formatUtcDateTime } from '@/lib/format';
import { Notice } from '@/components/ui';

interface AttendanceCodeManagerProps {
  sessionId: string;
  sessionStatus: AttendanceSessionStatus;
  initialStatus: AttendanceCodeStatus;
  initialRecords: AttendanceRecord[];
}

function formatRemaining(deadline: string | null, now: number): string {
  if (!deadline) return 'No active deadline';
  const remaining = Math.max(0, Date.parse(deadline) - now);
  if (remaining === 0) return 'Expired';
  const minutes = Math.floor(remaining / 60_000);
  const seconds = Math.floor((remaining % 60_000) / 1_000);
  return `${minutes}:${String(seconds).padStart(2, '0')} remaining`;
}

export function AttendanceCodeManager({
  sessionId,
  sessionStatus,
  initialStatus,
  initialRecords,
}: AttendanceCodeManagerProps) {
  const [status, setStatus] = useState(initialStatus);
  const [records, setRecords] = useState(initialRecords);
  const [durationMinutes, setDurationMinutes] = useState(10);
  const [lateMinutes, setLateMinutes] = useState(0);
  const [generatedCode, setGeneratedCode] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());

  const checkedIn = useMemo(
    () => records.filter((record) => record.status === 'present' || record.status === 'late'),
    [records],
  );
  const present = checkedIn.filter((record) => record.status === 'present').length;
  const late = checkedIn.length - present;
  const qrCount = checkedIn.filter((record) => record.verificationMethod === 'QR').length;
  const codeCount = checkedIn.filter((record) => record.verificationMethod === 'CODE').length;

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    let active = true;
    const refresh = async () => {
      try {
        const [codeResponse, sessionResponse] = await Promise.all([
          fetch(`/api/attendance/sessions/${sessionId}/code`),
          fetch(`/api/attendance/sessions/${sessionId}`),
        ]);
        const [codeData, sessionData] = await Promise.all([
          codeResponse.json(),
          sessionResponse.json(),
        ]);
        if (!codeResponse.ok || !sessionResponse.ok) {
          throw new Error(codeData.error || sessionData.error || 'Could not refresh attendance status.');
        }
        if (active) {
          setStatus(codeData.status);
          setRecords(sessionData.session.records);
          setError(null);
        }
      } catch (refreshError) {
        if (active) {
          setError(refreshError instanceof Error ? refreshError.message : 'Could not refresh attendance status.');
        }
      }
    };
    const timer = setInterval(() => void refresh(), 10_000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [sessionId]);

  async function performAction(action: 'generate' | 'revoke') {
    setBusy(true);
    setError(null);
    setGeneratedCode(null);
    setCopied(false);
    try {
      const response = await fetch(`/api/attendance/sessions/${sessionId}/code`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(action === 'generate'
          ? { action, durationMinutes, lateMinutes }
          : { action }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not update the attendance code.');
      setStatus(data.status);
      setGeneratedCode(data.code ?? null);
      announceAttendanceChange();
    } catch (actionError) {
      setError(actionError instanceof Error ? actionError.message : 'Could not update the attendance code.');
    } finally {
      setBusy(false);
    }
  }

  async function copyCode() {
    if (!generatedCode) return;
    try {
      await navigator.clipboard.writeText(generatedCode);
      setCopied(true);
    } catch {
      setError('Could not copy the code. Select and copy it manually.');
    }
  }

  const deadline = status.lateDeadline ?? status.expiresAt;
  const canManage = sessionStatus === 'draft' && status.status !== 'finalized';

  return (
    <section className="cv-card space-y-4 p-4 sm:p-5" aria-labelledby="attendance-code-title">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="attendance-code-title" className="flex items-center gap-2 text-sm font-semibold text-navy">
            <KeyRound size={16} />
            Student code check-in
          </h2>
          <p className="mt-1 text-xs text-muted">
            Attendance:{' '}
            <span className="font-semibold capitalize">
              {status.status === 'active' ? 'open' : status.status}
            </span>
            {status.locationEnabled && status.permittedRadiusMeters
              ? ` · GPS geofence ${status.permittedRadiusMeters}m`
              : ' · No classroom location configured — check-in unavailable'}
            {status.expiresAt ? ` · Closes ${formatUtcDateTime(status.expiresAt)}` : ''}
            {status.lateDeadline ? ` · Late ends ${formatUtcDateTime(status.lateDeadline)}` : ''}
          </p>
          {status.status === 'active' ? (
            <p className="mt-1 font-mono text-xs font-semibold text-navy" aria-live="polite">
              {formatRemaining(deadline, now)}
            </p>
          ) : null}
        </div>
        <div className="text-xs text-muted" aria-live="polite">
          <p>{checkedIn.length} of {records.length} checked in ({present} present, {late} late)</p>
          <p className="mt-1 text-faint">
            {qrCount} QR scan{qrCount === 1 ? '' : 's'} · {codeCount} manual code{codeCount === 1 ? '' : 's'}
          </p>
          {status.locationEnabled ? (
            <p className="mt-1 flex flex-wrap gap-2">
              <span className="inline-flex items-center gap-1 text-ok">
                <ShieldCheck size={13} /> {status.verifiedCount} verified
              </span>
              <span className="inline-flex items-center gap-1 text-warn">
                <Flag size={13} /> {status.flaggedCount} for review
              </span>
            </p>
          ) : null}
        </div>
      </div>

      {error ? <Notice tone="danger">{error}</Notice> : null}
      {generatedCode ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line bg-surface-2 p-3">
          <div>
            <p className="text-xs font-semibold text-muted">New code — shown only this time</p>
            <p className="mt-1 font-mono text-xl font-bold tracking-wider text-navy">{generatedCode}</p>
          </div>
          <button type="button" className="cv-btn cv-btn-secondary text-xs" onClick={copyCode}>
            {copied ? <Check size={14} /> : <Copy size={14} />}
            {copied ? 'Copied' : 'Copy'}
          </button>
        </div>
      ) : null}

      {checkedIn.length > 0 ? (
        <div>
          <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted">Checked-in students</p>
          <ul className="grid gap-1 text-xs sm:grid-cols-2">
            {checkedIn.map((record) => (
              <li key={record.id} className="rounded bg-surface-2 px-2 py-1.5">
                <div className="flex justify-between gap-2">
                  <span className="truncate">{record.indexNumber} · {record.studentName ?? 'Unnamed student'}</span>
                  <span className="shrink-0 capitalize">{record.status}</span>
                </div>
                <p className="mt-0.5 text-[11px] text-muted">
                  {record.verificationMethod === 'QR'
                    ? 'QR scan'
                    : record.verificationMethod === 'CODE'
                      ? 'Manual code'
                      : 'Manual mark'}
                </p>
                {status.locationEnabled && record.verificationStatus !== 'not_required' ? (
                  <p className={`mt-0.5 text-[11px] ${record.verificationStatus === 'flagged' ? 'text-warn' : 'text-ok'}`}>
                    {record.verificationStatus === 'flagged' ? 'Review' : 'GPS verified'}
                    {record.distanceFromSessionMeters !== null
                      ? ` · ${record.distanceFromSessionMeters.toFixed(0)}m away`
                      : ''}
                    {record.reportedAccuracyMeters !== null
                      ? ` · ±${Math.round(record.reportedAccuracyMeters)}m accuracy`
                      : ''}
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {canManage ? (
        <div className="flex flex-col gap-3 border-t border-line pt-3 sm:flex-row sm:items-end">
          <div className="grid flex-1 gap-3 sm:grid-cols-2">
            <label className="space-y-1 text-xs font-semibold text-muted">
              Replacement code validity
              <select
                className="cv-input"
                value={durationMinutes}
                onChange={(event) => setDurationMinutes(Number(event.target.value))}
                disabled={busy}
              >
                {[5, 10, 15, 20, 30].map((minutes) => (
                  <option key={minutes} value={minutes}>{minutes} minutes</option>
                ))}
              </select>
            </label>
            <label className="space-y-1 text-xs font-semibold text-muted">
              Late check-in grace period
              <select
                className="cv-input"
                value={lateMinutes}
                onChange={(event) => setLateMinutes(Number(event.target.value))}
                disabled={busy}
              >
                <option value={0}>Disabled</option>
                {[5, 10, 15, 20, 30].map((minutes) => (
                  <option key={minutes} value={minutes}>{minutes} minutes</option>
                ))}
              </select>
            </label>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void performAction('generate')}
              disabled={busy || !canManage}
              className="cv-btn cv-btn-primary text-xs"
              title="A replacement immediately invalidates the previous code."
            >
              <RefreshCw size={14} />
              {busy ? 'Working...' : status.status === 'none' ? 'Open attendance' : 'Reopen attendance'}
            </button>
            {status.status === 'active'
            || (status.status === 'expired' && status.lateDeadline && Date.parse(status.lateDeadline) > now) ? (
              <button
                type="button"
                onClick={() => void performAction('revoke')}
                disabled={busy}
                className="cv-btn cv-btn-secondary text-xs"
              >
                <ShieldOff size={14} />
                Close attendance
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
    </section>
  );
}
