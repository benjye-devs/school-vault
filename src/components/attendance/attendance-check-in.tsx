'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { CalendarClock, CheckCircle2, Crosshair, MapPin, ShieldCheck } from 'lucide-react';
import {
  ATTENDANCE_RADIUS_METERS,
  LOCATION_MESSAGES,
  type AttendanceLocation,
} from '@/lib/attendance-location';
import { requestAttendanceLocation } from '@/lib/geolocation';
import type { ActiveCheckInSession } from '@/server/services/attendance-codes';
import { announceAttendanceChange } from '@/lib/client';
import { Notice } from '@/components/ui';

type PermissionState = 'idle' | 'locating' | 'granted' | 'denied' | 'unavailable';
type VerificationProgress = 'idle' | 'locating' | 'ready' | 'submitting' | 'verified' | 'failed';

export function AttendanceCheckIn() {
  const [sessions, setSessions] = useState<ActiveCheckInSession[]>([]);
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

  const refreshSessions = useCallback(async () => {
    const response = await fetch('/api/attendance/check-in/sessions');
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Could not load active attendance sessions.');
    setSessions(data.sessions);
    setSelectedId((current) =>
      data.sessions.some((session: ActiveCheckInSession) => session.id === current)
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
          setError(loadError instanceof Error ? loadError.message : 'Could not load active attendance sessions.');
        }
      } finally {
        if (active) setLoading(false);
      }
    };
    void load();
    const refreshTimer = setInterval(() => {
      void refreshSessions().catch((loadError: unknown) => {
        if (active) setError(loadError instanceof Error ? loadError.message : 'Could not refresh sessions.');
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
  const alreadyMarked = selected?.myStatus === 'present' || selected?.myStatus === 'late';
  const radius = selected?.permittedRadiusMeters ?? ATTENDANCE_RADIUS_METERS;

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
      setPermissionState(message === LOCATION_MESSAGES.permissionDenied ? 'denied' : 'unavailable');
      setProgress('failed');
      return null;
    } finally {
      setLocating(false);
    }
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!selected) {
      setError('Select an active attendance session.');
      return;
    }
    const submittedLocation = location ?? await captureLocation();
    if (!submittedLocation) return;

    setSubmitting(true);
    setProgress('submitting');
    setError(null);
    setSuccess(null);
    setDistanceMeters(null);
    try {
      const response = await fetch('/api/attendance/check-in', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: selected.id,
          code,
          location: submittedLocation,
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not record attendance.');
      setSessions((current) => current.map((session) =>
        session.id === selected.id ? { ...session, myStatus: data.status } : session,
      ));
      setDistanceMeters(data.distanceMeters ?? null);
      setSuccess(
        `${LOCATION_MESSAGES.success} You are marked ${data.status === 'late' ? 'Late' : 'Present'}.`,
      );
      setProgress('verified');
      announceAttendanceChange();
      setCode('');
    } catch (submitError) {
      setError(submitError instanceof Error
        ? submitError.message
        : 'Could not record attendance. Please try again.');
      setProgress('failed');
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) {
    return <div className="cv-card p-5 text-sm text-muted" role="status">Loading active sessions…</div>;
  }

  return (
    <section className="cv-card space-y-4 p-4 sm:p-5" aria-labelledby="check-in-title">
      <div>
        <h2 id="check-in-title" className="flex items-center gap-2 text-sm font-semibold text-navy">
          <CalendarClock size={16} />
          Check in to class
        </h2>
        <p className="mt-1 text-xs text-muted">
          Choose an active session, enter the code from your representative, then confirm your
          location. We use one precise location fix only to verify you are within {radius} metres
          of the classroom. No continuous tracking is used.
        </p>
      </div>

      {error ? <Notice tone="danger">{error}</Notice> : null}
      {success ? (
        <Notice tone="success">
          <span className="flex items-center gap-2"><CheckCircle2 size={16} />{success}</span>
        </Notice>
      ) : null}

      {selected ? (
        <div className="grid gap-3 rounded-lg border border-line bg-surface p-3 text-xs sm:grid-cols-3">
          <div>
            <p className="font-semibold uppercase tracking-wider text-muted">Course</p>
            <p className="mt-0.5 text-navy">
              {selected.courseName}{selected.courseCode ? ` · ${selected.courseCode}` : ''}
            </p>
          </div>
          <div>
            <p className="font-semibold uppercase tracking-wider text-muted">Session</p>
            <p className="mt-0.5 text-navy">{selected.sessionDate} · {selected.startTime}</p>
            {selected.topic ? <p className="mt-0.5 text-muted">{selected.topic}</p> : null}
          </div>
          <div>
            <p className="font-semibold uppercase tracking-wider text-muted">Status</p>
            <p className="mt-0.5 text-navy">
              {alreadyMarked ? `Marked ${selected.myStatus}` : 'Open for check-in'}
            </p>
            <p className="mt-0.5 text-muted">
              {Math.max(0, Math.ceil(
                (Date.parse(selected.lateDeadline ?? selected.expiresAt) - now) / 60_000,
              ))} minute(s) remaining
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
        <form onSubmit={submit} className="space-y-3">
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
                    {session.courseName}{session.courseCode ? ` (${session.courseCode})` : ''} · {session.sessionDate} {session.startTime}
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
              disabled={submitting || locating || !code.trim() || alreadyMarked}
            >
              {submitting ? 'Verifying…' : 'Mark Attendance'}
            </button>
          </div>

          <div className="rounded-lg border border-line bg-surface-2/50 p-3" aria-live="polite">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="text-xs">
                <p className="flex items-center gap-2 font-semibold text-navy">
                  <MapPin size={15} />
                  Location permission: {permissionState === 'granted' ? 'Ready' : permissionState}
                </p>
                <p className="mt-1 text-muted">
                  {permissionState === 'granted' && location
                    ? `Detected ${location.latitude.toFixed(5)}, ${location.longitude.toFixed(5)} · accuracy ±${Math.round(location.accuracyMeters)}m`
                    : 'Precise location is required for this session. Your coordinates are not shared with other students.'}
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
              <p className="mt-2 text-xs text-muted">Waiting up to 15 seconds for a precise GPS fix…</p>
            ) : null}
            {progress === 'submitting' ? (
              <p className="mt-2 text-xs text-muted">Checking distance on the server…</p>
            ) : null}
          </div>

          <p className="text-xs text-muted">
            {selected.topic ? `${selected.topic} · ` : ''}
            Code closes at {new Date(selected.lateDeadline ?? selected.expiresAt).toLocaleTimeString()}.
            {alreadyMarked
              ? ` Your current status is ${selected.myStatus}.`
              : ` ${Math.max(0, Math.ceil((Date.parse(selected.lateDeadline ?? selected.expiresAt) - now) / 60_000))} minute(s) remain.`}
          </p>
        </form>
      )}
    </section>
  );
}
