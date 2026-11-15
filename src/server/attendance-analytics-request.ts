import { z } from 'zod';
import type { AttendanceAnalyticsFilters } from '@/server/services/attendance-analytics';

const querySchema = z.object({
  courseId: z.string().uuid().optional(),
  academicYear: z.string().trim().min(1).max(20).optional(),
  semester: z.coerce.number().int().min(1).max(3).optional(),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  threshold: z.coerce.number().int().min(1).max(100).default(75),
});

export function parseAttendanceAnalyticsFilters(
  url: URL,
): AttendanceAnalyticsFilters {
  return querySchema.parse(Object.fromEntries(url.searchParams));
}
