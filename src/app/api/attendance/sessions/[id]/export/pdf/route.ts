import { getAttendanceSession, getAttendanceRegisterContext } from '@/server/services/attendance';
import { createAttendanceRegisterPdf } from '@/server/services/attendance-register-pdf';
import { getMySchoolSettings } from '@/server/services/schools';
import { errorResponse } from '@/server/http';
import { requireActor } from '@/server/auth/guards';
import { forbidden } from '@/server/errors';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    const actor = await requireActor();
    if (actor.role !== 'admin' && actor.role !== 'course_rep') {
      throw forbidden('Only administrators and course representatives can export attendance registers.');
    }
    const { id } = await params;
    const url = new URL(request.url);
    const inline = url.searchParams.get('inline') === '1' || url.searchParams.get('print') === '1';

    const [session, school, context] = await Promise.all([
      getAttendanceSession(actor, id),
      getMySchoolSettings(actor),
      getAttendanceRegisterContext(actor, id),
    ]);
    const pdf = await createAttendanceRegisterPdf({
      school,
      session,
      lecturerName: context.lecturerName,
      programme: context.programme,
      level: context.level,
      classRepName: context.classRepName,
      classRepContact: context.classRepContact,
    });
    const filename = `class-attendance-sheet-${session.courseCode ?? session.courseName}-${session.sessionDate}.pdf`
      .replace(/[^a-zA-Z0-9._-]+/g, '-')
      .toLowerCase();
    return new Response(new Uint8Array(pdf), {
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${filename}"`,
        'Cache-Control': 'private, no-store',
      },
    });
  } catch (error) {
    return errorResponse(error);
  }
}
