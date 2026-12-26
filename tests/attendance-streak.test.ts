import { describe, expect, it } from 'vitest';
import { attendanceStreak } from '@/lib/attendance-streak';
import type { StudentAttendanceHistoryItem } from '@/lib/types';

function item(
  sessionDate: string,
  status: StudentAttendanceHistoryItem['status'],
): StudentAttendanceHistoryItem {
  return {
    id: `id-${sessionDate}-${status}`,
    sessionId: `session-${sessionDate}`,
    sessionDate,
    startTime: '09:00:00',
    courseId: 'course-1',
    courseName: 'Data Structures',
    courseCode: 'CS 210',
    topic: null,
    status,
    sessionStatus: 'finalized',
    markedAt: null,
  };
}

describe('attendanceStreak', () => {
  it('counts consecutive attended sessions from the most recent', () => {
    const history = [
      item('2026-12-24', 'present'),
      item('2026-12-23', 'late'),
      item('2026-12-22', 'present'),
      item('2026-12-21', 'absent'),
      item('2026-12-20', 'present'),
    ];
    expect(attendanceStreak(history)).toBe(3);
  });

  it('is zero when the latest session was missed', () => {
    expect(attendanceStreak([item('2026-12-24', 'absent'), item('2026-12-23', 'present')])).toBe(0);
  });

  it('skips pending records without breaking the streak', () => {
    const history = [
      item('2026-12-24', 'present'),
      item('2026-12-23', 'pending'),
      item('2026-12-22', 'present'),
    ];
    expect(attendanceStreak(history)).toBe(2);
  });

  it('handles empty history and out-of-order input', () => {
    expect(attendanceStreak([])).toBe(0);
    const history = [item('2026-12-22', 'present'), item('2026-12-24', 'present')];
    expect(attendanceStreak(history)).toBe(2);
  });
});
