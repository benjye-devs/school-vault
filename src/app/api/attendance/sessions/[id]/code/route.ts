import { z } from 'zod';
import { errorResponse, json, parseBody } from '@/server/http';
import { requireActor } from '@/server/auth/guards';
import {
  getAttendanceCodeStatus,
  manageAttendanceCode,
} from '@/server/services/attendance-codes';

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
    const status = await getAttendanceCodeStatus(actor, id);
    return json({ ok: true, status });
  } catch (error) {
    return errorResponse(error);
  }
}

const requestSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('generate'),
    durationMinutes: z.union([
      z.literal(5),
      z.literal(10),
      z.literal(15),
      z.literal(20),
      z.literal(30),
    ]),
    lateMinutes: z.union([
      z.literal(0),
      z.literal(5),
      z.literal(10),
      z.literal(15),
      z.literal(20),
      z.literal(30),
    ]),
  }),
  z.object({ action: z.literal('revoke') }),
]);

export async function POST(
  request: Request,
  context: RouteContext,
): Promise<Response> {
  try {
    const actor = await requireActor();
    const { id } = await context.params;
    const body = await parseBody(request, requestSchema);
    const result = await manageAttendanceCode(
      actor,
      id,
      body.action,
      body.action === 'generate'
        ? { durationMinutes: body.durationMinutes, lateMinutes: body.lateMinutes }
        : undefined,
    );
    return json({ ok: true, ...result });
  } catch (error) {
    return errorResponse(error);
  }
}
