/**
 * Shared "next class" selection for timetable-like entries.
 *
 * dayOfWeek uses the app convention Monday=0 … Sunday=6. Times are
 * 'HH:MM' 24-hour strings, so lexicographic comparison is chronological.
 */

export interface ClassLikeEntry {
  dayOfWeek: number;
  /** 'HH:MM' */
  startTime: string;
  /** 'HH:MM' */
  endTime: string;
  courseTitle: string;
  venue: string | null;
}

export const WEEKDAY_NAMES = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
] as const;

export function formatHHMM(now: Date): string {
  return `${String(now.getUTCHours()).padStart(2, '0')}:${String(now.getUTCMinutes()).padStart(2, '0')}`;
}

/** Monday=0 … Sunday=6 for a Date, in UTC (matches Ghana time on the server). */
export function timetableDayIndex(now: Date): number {
  const day = now.getUTCDay();
  return day === 0 ? 6 : day - 1;
}

/**
 * The next class at or after `now`: an in-progress class today counts as
 * "Now in session", otherwise the next upcoming session today, then the
 * following days (wrapping through the week). Returns null when there are
 * no entries at all.
 */
export function pickNextClass<T extends ClassLikeEntry>(
  entries: T[],
  now: Date,
): { entry: T; when: string } | null {
  if (entries.length === 0) return null;
  const nowHM = formatHHMM(now);
  const todayIndex = timetableDayIndex(now);
  const sorted = [...entries].sort(
    (a, b) => a.dayOfWeek - b.dayOfWeek || a.startTime.localeCompare(b.startTime),
  );

  for (let offset = 0; offset <= 7; offset += 1) {
    const dayIdx = (todayIndex + offset) % 7;
    const dayEntries = sorted.filter((e) => e.dayOfWeek === dayIdx);
    const upcoming = offset === 0 ? dayEntries.find((e) => e.endTime > nowHM) : dayEntries[0];
    if (upcoming) {
      const when =
        offset === 0
          ? upcoming.startTime <= nowHM
            ? 'Now in session'
            : 'Later today'
          : offset === 1
            ? 'Tomorrow'
            : WEEKDAY_NAMES[dayIdx];
      return { entry: upcoming, when };
    }
  }
  return null;
}
