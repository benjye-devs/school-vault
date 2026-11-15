import { getStudentAttendance } from '@/server/services/attendance';
import { errorResponse, json } from '@/server/http';
import { requireActor } from '@/server/auth/guards';

export async function GET(request: Request): Promise<Response> {
  try {
    const actor = await requireActor();
    const url = new URL(request.url);
    const targetStudentId = url.searchParams.get('studentId') || undefined;
    const result = await getStudentAttendance(actor, targetStudentId);
    return json({ ok: true, ...result });
  } catch (error) {
    return errorResponse(error);
  }
}
