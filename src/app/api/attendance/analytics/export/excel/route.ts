import { getAttendanceAnalytics } from '@/server/services/attendance-analytics';
import { createAttendanceExcelReport } from '@/server/services/attendance-analytics-reports';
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
    const report = await createAttendanceExcelReport(analytics);
    return new Response(new Uint8Array(report), {
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': 'attachment; filename="classvault-attendance-report.xlsx"',
        'Cache-Control': 'private, no-store',
      },
    });
  } catch (error) {
    return errorResponse(error);
  }
}
