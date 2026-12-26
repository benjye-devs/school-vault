import { describe, expect, it } from 'vitest';
import { pickNextClass, type ClassLikeEntry } from '@/lib/timetable-next';

function entry(
  dayOfWeek: number,
  startTime: string,
  endTime: string,
  courseTitle = 'Data Structures',
): ClassLikeEntry {
  return { dayOfWeek, startTime, endTime, courseTitle, venue: 'Lab 2' };
}

// 2026-12-28 is a Monday.
const monday = (h: number, m: number) => new Date(Date.UTC(2026, 11, 28, h, m));

describe('pickNextClass', () => {
  it('returns the in-progress class as Now in session', () => {
    const result = pickNextClass([entry(0, '09:00', '11:00')], monday(10, 30));
    expect(result?.when).toBe('Now in session');
    expect(result?.entry.courseTitle).toBe('Data Structures');
  });

  it('returns the next class later today', () => {
    const result = pickNextClass(
      [entry(0, '09:00', '11:00', 'Morning'), entry(0, '13:00', '15:00', 'Afternoon')],
      monday(11, 30),
    );
    expect(result?.when).toBe('Later today');
    expect(result?.entry.courseTitle).toBe('Afternoon');
  });

  it('rolls over to tomorrow, then wraps the week', () => {
    const entries = [entry(2, '08:00', '10:00', 'Wednesday class')];
    expect(pickNextClass(entries, monday(16, 0))?.when).toBe('Wednesday');
    const tomorrow = pickNextClass([entry(1, '08:00', '10:00')], monday(16, 0));
    expect(tomorrow?.when).toBe('Tomorrow');
    // Only a Monday class exists and it has ended: next is next Monday.
    const wrapped = pickNextClass([entry(0, '08:00', '10:00')], monday(16, 0));
    expect(wrapped?.when).toBe('Monday');
  });

  it('returns null for no entries', () => {
    expect(pickNextClass([], monday(10, 0))).toBeNull();
  });
});
