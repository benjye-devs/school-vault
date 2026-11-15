import { errorResponse, json } from '@/server/http';
import { requireActor } from '@/server/auth/guards';
import { listActiveAttendanceCheckIns } from '@/server/services/attendance-codes';

export async function GET(): Promise<Response> {
  try {
    const actor = await requireActor();
    const sessions = await listActiveAttendanceCheckIns(actor);
    return json({ ok: true, sessions });
  } catch (error) {
    return errorResponse(error);
  }
}
