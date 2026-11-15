import { z } from 'zod';
import { parseAttendanceAnalyticsFilters } from '@/server/attendance-analytics-request';
import { getStudentAttendanceAnalyticsHistory } from '@/server/services/attendance-analytics';
import { errorResponse, json } from '@/server/http';
import { requireActor } from '@/server/auth/guards';

const uuid = z.string().uuid();

export async function GET(request: Request): Promise<Response> {
  try {
    const actor = await requireActor();
    const url = new URL(request.url);
    const studentId = uuid.parse(url.searchParams.get('studentId'));
    const courseId = uuid.parse(url.searchParams.get('courseId'));
    const filters = parseAttendanceAnalyticsFilters(url);
    const history = await getStudentAttendanceAnalyticsHistory(
      actor,
      studentId,
      courseId,
      filters,
    );
    return json({ ok: true, history });
  } catch (error) {
    return errorResponse(error);
  }
}
