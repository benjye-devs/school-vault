'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CalendarClock,
  CheckCircle2,
  Crosshair,
  MapPin,
  Phone,
  QrCode,
  ShieldCheck,
  X,
} from 'lucide-react';
import type { AttendanceLocation } from '@/lib/attendance-location';
import {
  ATTENDANCE_RADIUS_METERS,
  LOCATION_MESSAGES,
} from '@/lib/attendance-location';
import { requestAttendanceLocation } from '@/lib/geolocation';
import type { ActiveCheckInSession } from '@/server/services/attendance-codes';
import type { AttendanceRecordStatus } from '@/lib/types';
import { announceAttendanceChange } from '@/lib/client';
import { Notice } from '@/components/ui';
import { QRScanner } from '@/components/attendance/QRScanner';

type PermissionState = 'idle' | 'locating' | 'granted' | 'denied' | 'unavailable';
type VerificationProgress =
  | 'idle'
  | 'locating'
  | 'ready'
  | 'submitting'
  | 'verified'
  | 'failed';

interface CheckInSession extends ActiveCheckInSession {
  qrToken?: string | null;
}

interface CodeInputProps {
  selected: CheckInSession | null;
  sessions: CheckInSession[];
  code: string;
  setCode: (code: string) => void;
  selectedId: string;
  setSelectedId: (id: string) => void;
  submitting: boolean;
  locating: boolean;
  alreadyMarked: boolean;
  error: string | null;
  setError: (e: string | null) => void;
  setSuccess: (s: string | null) => void;
  setLocation: (l: AttendanceLocation | null) => void;
  setDistanceMeters: (m: number | null) => void;
  setPermissionState: (p: PermissionState) => void;
  setProgress: (p: VerificationProgress) => void;
  onSubmit: (sessionId: string, code: string) => Promise<void>;
}

function CodeInput({
  selected,
  sessions,
  code,
  setCode,
  selectedId,
  setSelectedId,
  submitting,
  locating,
  alreadyMarked,
  error,
  setError,
  setSuccess,
  setLocation,
  setDistanceMeters,
  setPermissionState,
  setProgress,
  onSubmit,
}: CodeInputProps) {
  return (
    <form
      onSubmit={async (event) => {
        event.preventDefault();
        if (!selected) return;
        await onSubmit(selected.id, code);
      }}
      className="space-y-3"
    >
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(180px,0.75fr)_auto] sm:items-end">
        <label className="space-y-1 text-xs font-semibold text-muted">
          Active session
          <select
            className="cv-input"
            value={selectedId}
            onChange={(event) => {
              setSelectedId(event.target.value);
              setCode('');
              setSuccess(null);
              setError(null);
              setLocation(null);
              setDistanceMeters(null);
              setPermissionState('idle');
              setProgress('idle');
            }}
            disabled={submitting}
          >
            {sessions.map((session) => (
              <option key={session.id} value={session.id}>
                {session.courseName}
                {session.courseCode ? ` (${session.courseCode})` : ''}
                · {session.sessionDate} {session.startTime}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1 text-xs font-semibold text-muted">
          Attendance code
          <input
            className="cv-input font-mono uppercase tracking-wider"
            value={code}
            onChange={(event) => setCode(event.target.value.toUpperCase())}
            placeholder="ABC123-XYZ789"
            autoComplete="off"
            maxLength={14}
            required
            disabled={submitting || alreadyMarked}
          />
        </label>
        <button
          type="submit"
          className="cv-btn cv-btn-primary whitespace-nowrap"
          disabled={
            submitting || locating || !code.trim() || alreadyMarked
          }
        >
          {submitting ? 'Verifying…' : 'Mark Attendance'}
        </button>
      </div>
    </form>
  );
}

interface QRInputProps {
  selected: CheckInSession | null;
  location: AttendanceLocation | null;
  permissionState: PermissionState;
  distanceMeters: number | null;
  progress: VerificationProgress;
  submitting: boolean;
  locating: boolean;
  alreadyMarked: boolean;
  radius: number;
  qrToken: string | null;
  setQrToken: (t: string | null) => void;
  setShowScanner: (s: boolean) => void;
  setScannerStatus: (s: 'idle' | 'scanning' | 'success' | 'error') => void;
  setLocation: (l: AttendanceLocation | null) => void;
  setDistanceMeters: (m: number | null) => void;
  setPermissionState: (p: PermissionState) => void;
  setProgress: (p: VerificationProgress) => void;
  captureLocation: () => Promise<AttendanceLocation | null>;
  onSubmitQR: (token: string, loc: AttendanceLocation) => Promise<void>;
}

function QRInput({
  selected,
  location,
  permissionState,
  distanceMeters,
  progress,
  submitting,
  locating,
  alreadyMarked,
  radius,
  qrToken,
  setQrToken,
  setShowScanner,
  setScannerStatus,
  setLocation,
  setDistanceMeters,
  setPermissionState,
  setProgress,
  captureLocation,
  onSubmitQR,
}: QRInputProps) {
  const openScanner = async () => {
    if (!selected) return;
    if (!location) {
      const fix = await captureLocation();
      if (!fix) return;
    }
    setShowScanner(true);
  };

  return (
    <div className="space-y-3">
      <div
        className="rounded-lg border border-line bg-surface-2 p-3 text-xs sm:flex-row sm:items-center sm:justify-between"
      >
        <div className="text-xs">
          <p className="flex items-center gap-2 font-semibold text-navy">
            <MapPin size={15} />
            Location permission: {permissionState === 'granted' ? 'Ready' : permissionState}
          </p>
          <p className="mt-1 text-muted">
            {permissionState === 'granted' && location
              ? `Detected ${location.latitude.toFixed(5)}, ${location.longitude.toFixed(5)} · accuracy ±${Math.round(location.accuracyMeters)}m`
              : 'Precise location is required for QR check-in. Your coordinates are not shared with other students.'}
          </p>
        </div>
        <button
          type="button"
          className="cv-btn cv-btn-secondary"
          onClick={() => void captureLocation()}
          disabled={locating || submitting || alreadyMarked}
        >
          <Crosshair size={15} />
          {locating ? 'Detecting…' : location ? 'Retry location' : 'Use my location'}
        </button>
      </div>
      {distanceMeters !== null ? (
        <p className="mt-2 flex items-center gap-2 text-xs font-semibold text-ok">
          <ShieldCheck size={15} />
          Verified {distanceMeters.toFixed(0)}m from the classroom (limit {radius}m).
        </p>
      ) : null}
      {progress === 'locating' ? (
        <p className="mt-2 text-xs text-muted">
          Waiting up to 15 seconds for a precise GPS fix…
        </p>
      ) : null}
      {progress === 'submitting' ? (
        <p className="mt-2 text-xs text-muted">
          Checking distance on the server…
        </p>
      ) : null}

      <div className="flex flex-col gap-2">
        <button
          type="button"
          onClick={() => void openScanner()}
          disabled={submitting || alreadyMarked || locating}
          className="cv-btn cv-btn-primary w-full text-xs"
        >
          {locating ? 'Getting your location…' : 'Open Camera Scanner'}
        </button>
        <p className="text-xs text-muted">
          Camera access is requested only when you tap the scanner. GPS verification is still required after scanning.
        </p>
      </div>

      {qrToken && location ? (
        <div className="rounded-lg border border-ok/30 bg-ok-soft/30 p-3 text-xs">
          <p className="font-semibold text-ok">QR token ready</p>
          <p className="mt-1 text-muted">
            Scan the session QR code, then tap below to submit with your verified location.
          </p>
          <button
            type="button"
            onClick={() => {
              if (!selected || !qrToken || !location) return;
              void onSubmitQR(qrToken, location);
            }}
            disabled={submitting || alreadyMarked}
            className="cv-btn cv-btn-primary text-xs mt-2"
          >
            {submitting ? 'Submitting…' : 'Submit QR Attendance'}
          </button>
        </div>
      ) : null}
    </div>
  );
}

export function AttendanceCheckIn() {
  const [sessions, setSessions] = useState<CheckInSession[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [code, setCode] = useState('');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [locating, setLocating] = useState(false);
  const [location, setLocation] = useState<AttendanceLocation | null>(null);
  const [permissionState, setPermissionState] = useState<PermissionState>('idle');
  const [progress, setProgress] = useState<VerificationProgress>('idle');
  const [distanceMeters, setDistanceMeters] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());
  const [inputMethod, setInputMethod] = useState<'code' | 'qr'>('code');
  const [qrToken, setQrToken] = useState<string | null>(null);
  const [showScanner, setShowScanner] = useState(false);
  const [scannerStatus, setScannerStatus] = useState<'idle' | 'scanning' | 'success' | 'error'>(
    'idle',
  );

  const refreshSessions = useCallback(async () => {
    const response = await fetch('/api/attendance/check-in/sessions');
    const data = await response.json();
    if (!response.ok) {
      throw new Error(data.error || 'Could not load active attendance sessions.');
    }
    setSessions(data.sessions);
    setSelectedId((current) =>
      data.sessions.some((session: CheckInSession) => session.id === current)
        ? current
        : data.sessions[0]?.id ?? '',
    );
  }, []);

  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        await refreshSessions();
      } catch (loadError) {
        if (active) {
          setError(
            loadError instanceof Error
              ? loadError.message
              : 'Could not load active attendance sessions.',
          );
        }
      } finally {
        if (active) setLoading(false);
      }
    };
    void load();
    const refreshTimer = setInterval(() => {
      void refreshSessions().catch((loadError: unknown) => {
        if (active) {
          setError(
            loadError instanceof Error
              ? loadError.message
              : 'Could not refresh sessions.',
          );
        }
      });
    }, 20_000);
    const clockTimer = setInterval(() => setNow(Date.now()), 1_000);
    return () => {
      active = false;
      clearInterval(refreshTimer);
      clearInterval(clockTimer);
    };
  }, [refreshSessions]);

  const selected = useMemo(
    () => sessions.find((session) => session.id === selectedId) ?? null,
    [sessions, selectedId],
  );
  const alreadyMarked =
    selected?.myStatus === 'present' || selected?.myStatus === 'late';
  const radius = selected?.permittedRadiusMeters ?? ATTENDANCE_RADIUS_METERS;

  const remainingMinutes = selected
    ? Math.max(
        0,
        Math.ceil(
          (Date.parse(selected.lateDeadline ?? selected.expiresAt) - now) / 60_000,
        ),
      )
    : 0;

  async function captureLocation(): Promise<AttendanceLocation | null> {
    setLocating(true);
    setPermissionState('locating');
    setProgress('locating');
    setError(null);
    setSuccess(null);
    setDistanceMeters(null);
    try {
      const fix = await requestAttendanceLocation();
      setLocation(fix);
      setPermissionState('granted');
      setProgress('ready');
      return fix;
    } catch (locationError) {
      const message = locationError instanceof Error
        ? locationError.message
        : LOCATION_MESSAGES.unavailable;
      setError(message);
      setLocation(null);
      setPermissionState(
        message === LOCATION_MESSAGES.permissionDenied ? 'denied' : 'unavailable',
      );
      setProgress('failed');
      return null;
    } finally {
      setLocating(false);
    }
  }

  const handleQRScanned = useCallback(
    (token: string, loc: AttendanceLocation) => {
      setLocation(loc);
      setQrToken(token);
      setShowScanner(false);
      setScannerStatus('success');
    },
    [],
  );

  const handleQRCancel = useCallback(() => {
    setShowScanner(false);
    setScannerStatus('idle');
  }, []);

  async function submitCheckIn(
    sessionId: string,
    tokenOrCode: string,
    method: 'code' | 'qr',
  ): Promise<void> {
    const submittedLocation = location ?? await captureLocation();
    if (!submittedLocation) return;

    setSubmitting(true);
    setProgress('submitting');
    setError(null);
    setSuccess(null);
    setDistanceMeters(null);
    try {
      let data: { status: string; distanceMeters: number | null; error?: string };
      if (method === 'qr') {
        const response = await fetch('/api/attendance/qr-check-in', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ qrToken: tokenOrCode, location: submittedLocation }),
        });
        data = await response.json();
        if (!response.ok) throw new Error(data.error || 'Could not record attendance.');
        setSessions((current) =>
          current.map((session) =>
            session.id === sessionId
              ? { ...session, myStatus: data.status as AttendanceRecordStatus }
              : session,
          ),
        );
        setQrToken(null);
        setShowScanner(false);
        setScannerStatus('idle');
      } else {
        const response = await fetch('/api/attendance/check-in', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            sessionId,
            code: tokenOrCode,
            location: submittedLocation,
          }),
        });
        data = await response.json();
        if (!response.ok) throw new Error(data.error || 'Could not record attendance.');
        setSessions((current) =>
          current.map((session) =>
            session.id === sessionId
              ? { ...session, myStatus: data.status as AttendanceRecordStatus }
              : session,
          ),
        );
        setCode('');
      }
      setDistanceMeters(data.distanceMeters ?? null);
      setSuccess(
        `${LOCATION_MESSAGES.success} You are marked ${data.status === 'late' ? 'Late' : 'Present'}.`,
      );
      setProgress('verified');
      announceAttendanceChange();
    } catch (submitError) {
      setError(
        submitError instanceof Error
          ? submitError.message
          : 'Could not record attendance. Please try again.',
      );
      setProgress('failed');
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) {
    return (
      <div className="cv-card p-5 text-sm text-muted" role="status">
        Loading active sessions…
      </div>
    );
  }

  return (
    <section className="cv-card space-y-4 p-4 sm:p-5" aria-labelledby="check-in-title">
      <div>
        <h2 id="check-in-title" className="flex items-center gap-2 text-sm font-semibold text-navy">
          <CalendarClock size={16} />
          Check in to class
        </h2>
        <p className="mt-1 text-xs text-muted">
          Choose an active session, scan the QR code or enter the attendance code from your
          representative. Location verification is compulsory regardless of the method you choose.
          We use one precise location fix only to verify you are within {radius} metres of the
          classroom. No continuous tracking is used.
        </p>
      </div>

      {error ? <Notice tone="danger">{error}</Notice> : null}
      {success ? (
        <Notice tone="success">
          <span className="flex items-center gap-2">
            <span className="cv-pop inline-flex shrink-0">
              <CheckCircle2 size={20} />
            </span>
            {success}
          </span>
        </Notice>
      ) : null}

      {showScanner ? (
        <QRScanner
          location={location}
          onScanned={handleQRScanned}
          onCancel={handleQRCancel}
        />
      ) : null}

      {!showScanner && (
        <div>
          {selected ? (
            <div className="grid gap-3 rounded-lg border border-line bg-surface p-3 text-xs sm:grid-cols-3">
              <div>
                <p className="font-semibold uppercase tracking-wider text-muted">Course</p>
                <p className="mt-0.5 text-navy">
                  {selected.courseName}
                  {selected.courseCode ? ` · ${selected.courseCode}` : ''}
                </p>
              </div>
              <div>
                <p className="font-semibold uppercase tracking-wider text-muted">Session</p>
                <p className="mt-0.5 text-navy">
                  {selected.sessionDate} · {selected.startTime}
                </p>
                {selected.topic ? (
                  <p className="mt-0.5 text-muted">{selected.topic}</p>
                ) : null}
              </div>
              <div>
                <p className="font-semibold uppercase tracking-wider text-muted">Status</p>
                <p className="mt-0.5 text-navy">
                  {alreadyMarked ? `Marked ${selected.myStatus}` : 'Open for check-in'}
                </p>
                <p className="mt-0.5 text-muted">
                  {remainingMinutes} minute(s) remaining
                </p>
              </div>
            </div>
          ) : null}

          {sessions.length === 0 || !selected ? (
            <div className="space-y-1 rounded-lg bg-surface-2 p-3 text-sm text-muted">
              <p>There are no active attendance sessions right now.</p>
              <p className="text-xs">
                A course representative or administrator must open a session and generate a valid
                check-in code. If a session is already open, ask them to confirm that your student
                account is active and approved.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="grid gap-2 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={() => {
                    setInputMethod('code');
                    setQrToken(null);
                    setShowScanner(false);
                  }}
                  className={`cv-btn w-full text-xs text-left ${inputMethod === 'code' ? 'cv-btn-primary' : 'cv-btn-outline'}`}
                >
                  <MapPin size={14} className="mr-2" />
                  Enter Attendance Code
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setInputMethod('qr');
                    setCode('');
                    setLocation(null);
                    setPermissionState('idle');
                  }}
                  className={`cv-btn w-full text-xs text-left ${inputMethod === 'qr' ? 'cv-btn-primary' : 'cv-btn-outline'}`}
                >
                  <QrCode size={14} className="mr-2" />
                  Scan QR Code
                </button>
              </div>

              {inputMethod === 'code' ? (
                <CodeInput
                  selected={selected}
                  sessions={sessions}
                  code={code}
                  setCode={setCode}
                  selectedId={selectedId}
                  setSelectedId={setSelectedId}
                  submitting={submitting}
                  locating={locating}
                  alreadyMarked={alreadyMarked}
                  error={error}
                  setError={setError}
                  setSuccess={setSuccess}
                  setLocation={setLocation}
                  setDistanceMeters={setDistanceMeters}
                  setPermissionState={setPermissionState}
                  setProgress={setProgress}
                  onSubmit={(sessionId, codeValue) =>
                    submitCheckIn(sessionId, codeValue, 'code')
                  }
                />
              ) : (
                <QRInput
                  selected={selected}
                  location={location}
                  permissionState={permissionState}
                  distanceMeters={distanceMeters}
                  progress={progress}
                  submitting={submitting}
                  locating={locating}
                  alreadyMarked={alreadyMarked}
                  radius={radius}
                  qrToken={qrToken}
                  setQrToken={setQrToken}
                  setShowScanner={setShowScanner}
                  setScannerStatus={setScannerStatus}
                  setLocation={setLocation}
                  setDistanceMeters={setDistanceMeters}
                  setPermissionState={setPermissionState}
                  setProgress={setProgress}
                  captureLocation={captureLocation}
                  onSubmitQR={(token, loc) =>
                    submitCheckIn(selected!.id, token, 'qr')
                  }
                />
              )}
            </div>
          )}
        </div>
      )}

      {!showScanner && selected ? (
        <p className="text-xs text-muted">
          {selected?.topic ? `${selected.topic} · ` : ''}
          Code closes at{' '}
          {new Date(selected?.lateDeadline ?? selected?.expiresAt ?? 0).toLocaleTimeString()}.
          {alreadyMarked
            ? ` Your current status is ${selected.myStatus}.`
            : ` ${remainingMinutes} minute(s) remain.`}
        </p>
      ) : null}
    </section>
  );
}
