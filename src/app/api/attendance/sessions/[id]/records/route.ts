import { z } from 'zod';
import { updateAttendanceRecords } from '@/server/services/attendance';
import { errorResponse, json, parseBody } from '@/server/http';
import { requireActor } from '@/server/auth/guards';

interface RouteContext {
  params: Promise<{ id: string }>;
}

const updateSchema = z.object({
  records: z.array(
    z.object({
      studentId: z.string().min(1),
      status: z.enum(['pending', 'present', 'absent', 'late']),
    }),
  ),
  finalize: z.boolean().optional(),
});

export async function POST(
  request: Request,
  context: RouteContext,
): Promise<Response> {
  try {
    const actor = await requireActor();
    const { id } = await context.params;
    const body = await parseBody(request, updateSchema);
    const result = await updateAttendanceRecords(
      actor,
      id,
      body.records,
      body.finalize,
    );
    return json({ ok: true, ...result });
  } catch (error) {
    return errorResponse(error);
  }
}
