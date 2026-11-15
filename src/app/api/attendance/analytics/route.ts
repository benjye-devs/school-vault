import { getAttendanceAnalytics } from '@/server/services/attendance-analytics';
import { parseAttendanceAnalyticsFilters } from '@/server/attendance-analytics-request';
import { errorResponse, json } from '@/server/http';
import { requireActor } from '@/server/auth/guards';

export async function GET(request: Request): Promise<Response> {
  try {
    const actor = await requireActor();
    const filters = parseAttendanceAnalyticsFilters(new URL(request.url));
    const analytics = await getAttendanceAnalytics(actor, filters);
    return json({ ok: true, analytics });
  } catch (error) {
    return errorResponse(error);
  }
}
