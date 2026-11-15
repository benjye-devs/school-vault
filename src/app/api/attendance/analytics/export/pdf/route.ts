import { getAttendanceAnalytics } from '@/server/services/attendance-analytics';
import { createAttendancePdfReport } from '@/server/services/attendance-analytics-reports';
import { parseAttendanceAnalyticsFilters } from '@/server/attendance-analytics-request';
import { errorResponse } from '@/server/http';
import { requireActor } from '@/server/auth/guards';

export async function GET(request: Request): Promise<Response> {
  try {
    const actor = await requireActor();
    const analytics = await getAttendanceAnalytics(
      actor,
      parseAttendanceAnalyticsFilters(new URL(request.url)),
    );
    const report = await createAttendancePdfReport(analytics);
    return new Response(new Uint8Array(report), {
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': 'attachment; filename="classvault-attendance-report.pdf"',
        'Cache-Control': 'private, no-store',
      },
    });
  } catch (error) {
    return errorResponse(error);
  }
}
