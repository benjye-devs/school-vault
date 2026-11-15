import { getAttendanceAnalytics } from '@/server/services/attendance-analytics';
import { createAttendancePdfReport } from '@/server/services/attendance-analytics-reports';
import { parseAttendanceAnalyticsFilters } from '@/server/attendance-analytics-request';
import { errorResponse } from '@/server/http';
import { requireActor } from '@/server/auth/guards';
import { badRequest } from '@/server/errors';

export async function GET(request: Request): Promise<Response> {
  try {
    const actor = await requireActor();
    const reportType = new URL(request.url).searchParams.get('reportType') ?? 'summary';
    if (reportType !== 'summary' && reportType !== 'register') {
      throw badRequest('Choose a supported attendance PDF report type.');
    }
    const analytics = await getAttendanceAnalytics(
      actor,
      parseAttendanceAnalyticsFilters(new URL(request.url)),
    );
    const report = await createAttendancePdfReport(analytics, reportType);
    return new Response(new Uint8Array(report), {
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="classvault-attendance-${reportType}.pdf"`,
        'Cache-Control': 'private, no-store',
      },
    });
  } catch (error) {
    return errorResponse(error);
  }
}
