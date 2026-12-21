'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { AlertCircle, Calendar, Check, Clock, Copy, Crosshair, MapPin } from 'lucide-react';
import {
  ATTENDANCE_RADIUS_METERS,
  LOCATION_MESSAGES,
  MAX_GPS_ACCURACY_METERS,
  type AttendanceLocation,
} from '@/lib/attendance-location';
import { requestAttendanceLocation } from '@/lib/geolocation';
import type { Course } from '@/lib/types';
import { announceAttendanceChange } from '@/lib/client';
import { Notice } from '@/components/ui';

interface CreateSessionFormProps {
  courses: Course[];
  isAdmin: boolean;
}

export function CreateSessionForm({ courses, isAdmin }: CreateSessionFormProps) {
  const router = useRouter();

  const todayStr = new Date().toISOString().slice(0, 10);
  const now = new Date();
  const timeStr = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;

  const [courseId, setCourseId] = useState(courses[0]?.id || '');
  const [sessionDate, setSessionDate] = useState(todayStr);
  const [startTime, setStartTime] = useState(timeStr);
  const [topic, setTopic] = useState('');
  const selectedCourse = courses.find((c) => c.id === courseId) ?? courses[0];
  const [programme, setProgramme] = useState(selectedCourse?.programme ?? '');
  const [level, setLevel] = useState(selectedCourse?.level ?? '');
  const [allowDuplicate, setAllowDuplicate] = useState(false);
  const [enableCodeCheckIn, setEnableCodeCheckIn] = useState(true);
  const [codeDuration, setCodeDuration] = useState(10);
  const [lateDuration, setLateDuration] = useState(0);
  const [location, setLocation] = useState<AttendanceLocation | null>(null);
  const [locationConfirmed, setLocationConfirmed] = useState(false);
  const [locating, setLocating] = useState(false);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [generated, setGenerated] = useState<{
    sessionId: string;
    code: string;
    expiresAt: string;
    copied: boolean;
  } | null>(null);

  async function detectLocation() {
    setError(null);
    setLocating(true);
    setLocation(null);
    setLocationConfirmed(false);
    try {
      const fix = await requestAttendanceLocation();
      setLocation(fix);
    } catch (detectError) {
      setError(detectError instanceof Error
        ? detectError.message
        : LOCATION_MESSAGES.unavailable);
    } finally {
      setLocating(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    if (!courseId) {
      setError('Please select a course.');
      return;
    }
    if (!sessionDate) {
      setError('Please choose a session date.');
      return;
    }
    if (!startTime) {
      setError('Please provide a start time.');
      return;
    }
    if (!location || !locationConfirmed) {
      setError('Detect and confirm the classroom location before creating a session.');
      return;
    }

    setIsSubmitting(true);

    try {
      const res = await fetch('/api/attendance/sessions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          courseId,
          sessionDate,
          startTime,
          topic: topic.trim() || undefined,
          programme: programme.trim() || undefined,
          level: level.trim() || undefined,
          allowDuplicate: isAdmin ? allowDuplicate : undefined,
          location,
          codeCheckIn: enableCodeCheckIn
            ? { durationMinutes: codeDuration, lateMinutes: lateDuration }
            : undefined,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to create attendance session.');
      }

      announceAttendanceChange();

      if (data.session.checkInCode) {
        setGenerated({
          sessionId: data.session.id,
          code: data.session.checkInCode,
          expiresAt: data.session.checkInCodeExpiresAt,
          copied: false,
        });
      } else {
        router.push(`/attendance/${data.session.id}`);
        router.refresh();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong.');
      setIsSubmitting(false);
    }
  }

  if (courses.length === 0) {
    return (
      <div className="cv-card p-6 text-center">
        <AlertCircle size={32} className="mx-auto text-warn" />
        <p className="mt-3 font-semibold text-navy">No Assigned Courses</p>
        <p className="mt-1 text-sm text-muted">
          You are not currently assigned as a representative for any active courses.
        </p>
        <Link href="/attendance" className="cv-btn cv-btn-secondary mt-4">
          Back to Attendance
        </Link>
      </div>
    );
  }

  if (generated) {
    return (
      <div className="cv-card max-w-xl space-y-5 p-6">
        <Notice tone="success">
          Attendance session created. Share this code with enrolled students before it expires.
          It is shown only once and cannot be recovered after leaving this screen.
        </Notice>
        <div className="rounded-lg border border-line bg-surface-2 p-4 text-center">
          <p className="text-xs font-semibold uppercase tracking-wider text-muted">Attendance code</p>
          <p className="mt-2 break-all font-mono text-2xl font-bold tracking-wider text-navy sm:text-3xl">
            {generated.code}
          </p>
          <p className="mt-2 text-xs text-muted">
            Expires {new Date(generated.expiresAt).toLocaleString()}
          </p>
        </div>
        <div className="flex flex-col gap-3 sm:flex-row sm:justify-end">
          <button
            type="button"
            className="cv-btn cv-btn-secondary"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(generated.code);
                setGenerated({ ...generated, copied: true });
              } catch {
                setError('Could not copy the code. Select and copy it manually.');
              }
            }}
          >
            {generated.copied ? <Check size={16} /> : <Copy size={16} />}
            {generated.copied ? 'Copied' : 'Copy code'}
          </button>
          <Link href={`/attendance/${generated.sessionId}`} className="cv-btn cv-btn-primary">
            Open attendance register
          </Link>
        </div>
        {error ? <Notice tone="danger">{error}</Notice> : null}
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="cv-card space-y-5 p-6 max-w-xl">
      {error ? (
        <Notice tone="danger">
          <div className="flex items-center gap-2">
            <AlertCircle size={16} className="shrink-0" />
            <span>{error}</span>
          </div>
        </Notice>
      ) : null}

      {/* Course Selection */}
      <div className="space-y-1.5">
        <label htmlFor="course" className="block text-xs font-semibold uppercase tracking-wider text-muted">
          Course <span className="text-danger">*</span>
        </label>
        <div className="relative">
          <select
            id="course"
            value={courseId}
            onChange={(e) => {
              const nextId = e.target.value;
              setCourseId(nextId);
              const nextCourse = courses.find((c) => c.id === nextId);
              setProgramme(nextCourse?.programme ?? '');
              setLevel(nextCourse?.level ?? '');
            }}
            disabled={isSubmitting}
            className="cv-input"
            required
          >
            {courses.map((c) => (
              <option key={c.id} value={c.id}>
                {c.courseName} {c.courseCode ? `(${c.courseCode})` : ''} — {c.academicYear} Sem {c.semester}
              </option>
            ))}
          </select>
        </div>
        <p className="text-xs text-faint">
          {isAdmin ? 'Admins can create sessions for any course.' : 'Select from courses you represent.'}
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <label htmlFor="programme" className="block text-xs font-semibold uppercase tracking-wider text-muted">
            Programme <span className="font-normal text-faint">(optional)</span>
          </label>
          <input
            id="programme"
            type="text"
            value={programme}
            onChange={(e) => setProgramme(e.target.value)}
            disabled={isSubmitting}
            className="cv-input"
            placeholder="e.g. BSc Information Technology"
            maxLength={160}
          />
          <p className="text-xs text-faint">Stored on this attendance session/register.</p>
        </div>
        <div className="space-y-1.5">
          <label htmlFor="level" className="block text-xs font-semibold uppercase tracking-wider text-muted">
            Level <span className="font-normal text-faint">(optional)</span>
          </label>
          <input
            id="level"
            type="text"
            value={level}
            onChange={(e) => setLevel(e.target.value)}
            disabled={isSubmitting}
            className="cv-input"
            placeholder="e.g. 300"
            maxLength={60}
          />
          <p className="text-xs text-faint">Defaults from the course when available.</p>
        </div>
      </div>

      {/* Date & Time Row */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <label htmlFor="date" className="block text-xs font-semibold uppercase tracking-wider text-muted">
            Session Date <span className="text-danger">*</span>
          </label>
          <div className="relative">
            <input
              id="date"
              type="date"
              value={sessionDate}
              onChange={(e) => setSessionDate(e.target.value)}
              disabled={isSubmitting}
              className="cv-input"
              required
            />
          </div>
        </div>

        <div className="space-y-1.5">
          <label htmlFor="time" className="block text-xs font-semibold uppercase tracking-wider text-muted">
            Start Time <span className="text-danger">*</span>
          </label>
          <div className="relative">
            <input
              id="time"
              type="time"
              value={startTime}
              onChange={(e) => setStartTime(e.target.value)}
              disabled={isSubmitting}
              className="cv-input"
              required
            />
          </div>
        </div>
      </div>

      {/* Topic / Description */}
      <div className="space-y-1.5">
        <label htmlFor="topic" className="block text-xs font-semibold uppercase tracking-wider text-muted">
          Session Topic / Description <span className="text-faint">(Optional)</span>
        </label>
        <input
          id="topic"
          type="text"
          value={topic}
          onChange={(e) => setTopic(e.target.value)}
          placeholder="e.g. Lecture 4: Graph Traversals & BFS"
          maxLength={300}
          disabled={isSubmitting}
          className="cv-input"
        />
        <p className="text-xs text-faint">Max 300 characters.</p>
      </div>

      {/* Classroom location */}
      <div className="space-y-3 rounded-lg border border-line bg-surface p-4">
        <div className="flex items-start gap-2">
          <MapPin size={17} className="mt-0.5 shrink-0 text-accent" />
          <div>
            <p className="text-sm font-semibold text-navy">Classroom location</p>
            <p className="mt-1 text-xs text-muted">
              A single precise location fix is required. Students will only be allowed to check in
              within {ATTENDANCE_RADIUS_METERS} metres of this point. GPS accuracy must be
              {` ${MAX_GPS_ACCURACY_METERS} `}metres or better. We do not track anyone continuously.
            </p>
          </div>
        </div>

        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <button
            type="button"
            className="cv-btn cv-btn-secondary"
            onClick={() => void detectLocation()}
            disabled={locating || isSubmitting}
          >
            <Crosshair size={16} />
            {locating ? 'Detecting location…' : location ? 'Detect again' : 'Detect classroom location'}
          </button>
          <button
            type="button"
            className="cv-btn cv-btn-primary"
            onClick={() => setLocationConfirmed(true)}
            disabled={!location || locationConfirmed || isSubmitting}
          >
            {locationConfirmed ? <Check size={16} /> : null}
            {locationConfirmed ? 'Location confirmed' : 'Confirm classroom location'}
          </button>
        </div>

        {location ? (
          <div className="rounded-lg bg-surface-2 p-3 text-xs">
            <p className="font-mono text-navy">
              {location.latitude.toFixed(6)}, {location.longitude.toFixed(6)}
            </p>
            <p className="mt-1 text-muted">
              GPS accuracy ±{Math.round(location.accuracyMeters)}m · permitted radius {ATTENDANCE_RADIUS_METERS}m
            </p>
          </div>
        ) : (
          <p className="text-xs text-faint" aria-live="polite">
            No location detected yet. Browser permission is requested only when you tap the button.
          </p>
        )}
      </div>

      {/* Admin duplicate checkbox */}
      <div className="space-y-3 rounded-lg border border-line p-4">
        <label className="flex items-start gap-2 text-sm font-medium text-navy">
          <input
            type="checkbox"
            checked={enableCodeCheckIn}
            onChange={(event) => setEnableCodeCheckIn(event.target.checked)}
            disabled={isSubmitting}
            className="mt-0.5 rounded border-line"
          />
          Enable student code check-in
        </label>
        {enableCodeCheckIn ? (
          <>
            <p className="text-xs text-muted">
              The code opens as soon as the session is created and closes when its validity plus
              late grace period ends. You can close it early or open a fresh window from the
              session page.
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <label htmlFor="code-duration" className="text-xs font-semibold text-muted">
                  Code validity
                </label>
                <select
                  id="code-duration"
                  value={codeDuration}
                  onChange={(event) => setCodeDuration(Number(event.target.value))}
                  disabled={isSubmitting}
                  className="cv-input"
                >
                  {[5, 10, 15, 20, 30].map((minutes) => (
                    <option key={minutes} value={minutes}>{minutes} minutes</option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <label htmlFor="late-duration" className="text-xs font-semibold text-muted">
                  Late check-in grace period
                </label>
                <select
                  id="late-duration"
                  value={lateDuration}
                  onChange={(event) => setLateDuration(Number(event.target.value))}
                  disabled={isSubmitting}
                  className="cv-input"
                >
                  <option value={0}>Disabled</option>
                  {[5, 10, 15, 20, 30].map((minutes) => (
                    <option key={minutes} value={minutes}>{minutes} minutes</option>
                  ))}
                </select>
              </div>
            </div>
          </>
        ) : null}
        <p className="text-xs text-muted">
          Each code is random, session-specific, stored as a salted hash, and shown once after creation.
        </p>
      </div>

      {/* Admin duplicate checkbox */}
      {isAdmin ? (
        <div className="flex items-center gap-2 rounded-lg bg-surface-2 p-3 text-xs text-muted">
          <input
            id="allow-dup"
            type="checkbox"
            checked={allowDuplicate}
            onChange={(e) => setAllowDuplicate(e.target.checked)}
            className="rounded border-line"
          />
          <label htmlFor="allow-dup">
            Allow duplicate session for same course, date, and time
          </label>
        </div>
      ) : null}

      {/* Actions */}
      <div className="flex items-center justify-end gap-3 pt-3 border-t border-line">
        <Link href="/attendance" className="cv-btn cv-btn-secondary">
          Cancel
        </Link>
        <button
          type="submit"
          disabled={isSubmitting}
          className="cv-btn cv-btn-primary"
        >
          {isSubmitting ? 'Creating Session...' : 'Create & Take Attendance'}
        </button>
      </div>
    </form>
  );
}
