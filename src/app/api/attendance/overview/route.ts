import {
  getAdminAttendanceOverview,
  getCourseRepAttendanceSummary,
} from '@/server/services/attendance';
import { errorResponse, json } from '@/server/http';
import { requireActor } from '@/server/auth/guards';

export async function GET(): Promise<Response> {
  try {
    const actor = await requireActor();
    if (actor.role === 'admin') {
      const overview = await getAdminAttendanceOverview(actor);
      return json({ ok: true, role: 'admin', overview });
    }
    if (actor.role === 'course_rep') {
      const summary = await getCourseRepAttendanceSummary(actor);
      return json({ ok: true, role: 'course_rep', summary });
    }
    return json({ ok: true, role: 'student' });
  } catch (error) {
    return errorResponse(error);
  }
}
