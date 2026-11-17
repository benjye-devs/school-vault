'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { CalendarClock, CheckCircle2 } from 'lucide-react';
import type { ActiveCheckInSession } from '@/server/services/attendance-codes';
import { announceAttendanceChange } from '@/lib/client';
import { Notice } from '@/components/ui';

export function AttendanceCheckIn() {
  const [sessions, setSessions] = useState<ActiveCheckInSession[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [code, setCode] = useState('');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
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

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!selected) {
      setError('Select an active attendance session.');
      return;
    }
    setSubmitting(true);
    setError(null);
    setSuccess(null);
    try {
      const response = await fetch('/api/attendance/check-in', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: selected.id, code }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not record attendance.');
      setSessions((current) => current.map((session) =>
        session.id === selected.id ? { ...session, myStatus: data.status } : session,
      ));
      setSuccess(data.status === 'late'
        ? 'Attendance successfully recorded. You are marked Late.'
        : 'Attendance successfully recorded. You are marked Present.');
      announceAttendanceChange();
      setCode('');
    } catch (submitError) {
      setError(submitError instanceof Error
        ? submitError.message
        : 'Could not record attendance. Please try again.');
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
          Choose an active session and enter the code provided by your course representative.
        </p>
      </div>

      {error ? <Notice tone="danger">{error}</Notice> : null}
      {success ? (
        <Notice tone="success">
          <span className="flex items-center gap-2"><CheckCircle2 size={16} />{success}</span>
        </Notice>
      ) : null}

      {sessions.length === 0 ? (
        <div className="space-y-1 rounded-lg bg-surface-2 p-3 text-sm text-muted">
          <p>There are no active attendance sessions right now.</p>
          <p className="text-xs">
            A course representative or administrator must open a session and generate a valid
            check-in code. If a session is already open, ask them to confirm that your student
            account is active and approved.
          </p>
        </div>
      ) : (
        <form onSubmit={submit} className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(180px,0.75fr)_auto] sm:items-end">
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
              disabled={submitting || selected?.myStatus === 'present' || selected?.myStatus === 'late'}
            />
          </label>
          <button
            type="submit"
            className="cv-btn cv-btn-primary"
            disabled={
              submitting
              || !code.trim()
              || selected?.myStatus === 'present'
              || selected?.myStatus === 'late'
            }
          >
            {submitting ? 'Submitting…' : 'Submit'}
          </button>
          {selected ? (
            <p className="text-xs text-muted sm:col-span-3">
              {selected.topic ? `${selected.topic} · ` : ''}
              Code closes at {new Date(selected.lateDeadline ?? selected.expiresAt).toLocaleTimeString()}.
              {selected.myStatus !== 'pending'
                ? ` Your current status is ${selected.myStatus}.`
                : ` ${Math.max(0, Math.ceil((Date.parse(selected.lateDeadline ?? selected.expiresAt) - now) / 60_000))} minute(s) remain.`}
            </p>
          ) : null}
        </form>
      )}
    </section>
  );
}
