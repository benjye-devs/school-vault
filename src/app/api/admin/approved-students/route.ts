import { z } from 'zod';
import { addApprovedStudent, listApprovedStudents } from '@/server/services/admin';
import { errorResponse, json, parseBody } from '@/server/http';
import { requireActor } from '@/server/auth/guards';

export async function GET(): Promise<Response> {
  try {
    const actor = await requireActor();
    const students = await listApprovedStudents(actor);
    return json({ ok: true, students });
  } catch (error) {
    return errorResponse(error);
  }
}

const schema = z.object({
  indexNumber: z.string().min(1, 'Enter an index number.'),
  fullName: z.string().max(120).optional().nullable(),
});

export async function POST(request: Request): Promise<Response> {
  try {
    const actor = await requireActor();
    const body = await parseBody(request, schema);
    const student = await addApprovedStudent(actor, body.indexNumber, body.fullName ?? null);
    return json({ ok: true, student }, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
