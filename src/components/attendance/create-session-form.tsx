'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { AlertCircle, Calendar, Clock, BookOpen, FileText } from 'lucide-react';
import type { Course } from '@/lib/types';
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
  const [allowDuplicate, setAllowDuplicate] = useState(false);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
          allowDuplicate: isAdmin ? allowDuplicate : undefined,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to create attendance session.');
      }

      router.push(`/attendance/${data.session.id}`);
      router.refresh();
    } catch (err: any) {
      setError(err.message || 'Something went wrong.');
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
            onChange={(e) => setCourseId(e.target.value)}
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
