import type { StudentAttendanceHistoryItem } from '@/lib/types';

/**
 * Current attendance streak: consecutive attended sessions (present or late)
 * counting backwards from the most recent session. An absence breaks the
 * streak; a pending record neither extends nor breaks it. Duplicate
 * records for the same session date count once (best status wins).
 */
export function attendanceStreak(history: StudentAttendanceHistoryItem[]): number {
  const byDate = new Map<string, StudentAttendanceHistoryItem['status']>();
  for (const item of history) {
    const existing = byDate.get(item.sessionDate);
    if (existing === 'present' || existing === 'late') continue;
    byDate.set(item.sessionDate, item.status);
  }

  const datesDesc = [...byDate.keys()].sort((a, b) => b.localeCompare(a));
  let streak = 0;
  for (const date of datesDesc) {
    const status = byDate.get(date);
    if (status === 'present' || status === 'late') {
      streak += 1;
    } else if (status === 'absent') {
      break;
    }
    // 'pending' and any other status: skip without breaking the streak.
  }
  return streak;
}
