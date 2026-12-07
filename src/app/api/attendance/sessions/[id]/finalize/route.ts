import { requireActor } from '@/server/auth/guards';
import { errorResponse, json } from '@/server/http';
import { finalizeAttendanceSession } from '@/server/services/attendance';

interface RouteContext {
  params: Promise<{ id: string }>;
}

/** Finalize an attendance session and automatically mark unmarked enrolled students ABSENT. */
export async function POST(
  _request: Request,
  context: RouteContext,
): Promise<Response> {
  try {
    const actor = await requireActor();
    const { id } = await context.params;
    const result = await finalizeAttendanceSession(actor, id);
    return json({ ok: true, ...result });
  } catch (error) {
    return errorResponse(error);
  }
}
