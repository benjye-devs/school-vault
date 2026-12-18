import { getAttendanceSession } from '@/server/services/attendance';
import { createAttendanceRegisterPdf } from '@/server/services/attendance-register-pdf';
import { getMySchoolSettings } from '@/server/services/schools';
import { errorResponse } from '@/server/http';
import { requireActor } from '@/server/auth/guards';

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    const actor = await requireActor();
    const { id } = await params;
    const [session, school] = await Promise.all([
      getAttendanceSession(actor, id),
      getMySchoolSettings(actor),
    ]);
    const pdf = await createAttendanceRegisterPdf({
      school,
      session,
      lecturerName: session.creatorRole === 'admin' ? session.creatorName : null,
      programme: null,
      level: null,
    });
    const filename = `attendance-register-${session.courseCode ?? session.courseName}-${session.sessionDate}.pdf`
      .replace(/[^a-zA-Z0-9._-]+/g, '-')
      .toLowerCase();
    return new Response(new Uint8Array(pdf), {
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Cache-Control': 'private, no-store',
      },
    });
  } catch (error) {
    return errorResponse(error);
  }
}
