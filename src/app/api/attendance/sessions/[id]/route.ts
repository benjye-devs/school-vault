import {
  deleteAttendanceSession,
  getAttendanceSession,
} from '@/server/services/attendance';
import { errorResponse, json } from '@/server/http';
import { requireActor } from '@/server/auth/guards';

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function GET(
  _request: Request,
  context: RouteContext,
): Promise<Response> {
  try {
    const actor = await requireActor();
    const { id } = await context.params;
    const session = await getAttendanceSession(actor, id);
    return json({ ok: true, session });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE(
  _request: Request,
  context: RouteContext,
): Promise<Response> {
  try {
    const actor = await requireActor();
    const { id } = await context.params;
    await deleteAttendanceSession(actor, id);
    return json({ ok: true });
  } catch (error) {
    return errorResponse(error);
  }
}
